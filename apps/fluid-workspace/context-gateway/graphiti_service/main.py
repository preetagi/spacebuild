"""Private Graphiti adapter for the Space Mango Context Gateway.

This service is intentionally not the upstream Graphiti REST or MCP server.
It accepts only opaque host-derived group IDs and a small allowlisted API.
"""

from __future__ import annotations

import hmac
import logging
import os
import re
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Path, status
from pydantic import BaseModel, ConfigDict, Field

from graphiti_core import Graphiti
from graphiti_core.cross_encoder.openai_reranker_client import OpenAIRerankerClient
from graphiti_core.embedder.openai import OpenAIEmbedder, OpenAIEmbedderConfig
from graphiti_core.llm_client.config import LLMConfig
from graphiti_core.llm_client.openai_generic_client import OpenAIGenericClient
from graphiti_core.nodes import EpisodeType, EpisodicNode


GROUP_ID = re.compile(r"^sm_[0-9a-f]{64}$")
EPISODE_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
logger = logging.getLogger(__name__)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Scope(StrictModel):
    group_id: str = Field(pattern=GROUP_ID.pattern)


class SearchRequest(Scope):
    query: str = Field(min_length=1, max_length=2000)
    limit: int = Field(default=5, ge=1, le=8)


class EpisodeRequest(Scope):
    episode_id: str = Field(pattern=EPISODE_ID.pattern)
    content: str = Field(min_length=1, max_length=4000)
    kind: Literal["project_principle", "user_context"] = "user_context"


class ListRequest(Scope):
    limit: int = Field(default=30, ge=1, le=50)
    kind: Literal["all", "project_principle", "user_context"] = "all"


class DeleteRequest(Scope):
    pass


def service_token() -> str:
    token = os.environ.get("SPACE_MANGO_GRAPHITI_SERVICE_TOKEN", "")
    if len(token) < 32:
        raise RuntimeError("SPACE_MANGO_GRAPHITI_SERVICE_TOKEN must contain at least 32 characters")
    return token


def require_service_token(authorization: Annotated[str | None, Header()] = None) -> None:
    expected = service_token()
    scheme, _, supplied = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized")


def iso(value: Any) -> str | None:
    return value.isoformat() if hasattr(value, "isoformat") else None


@asynccontextmanager
async def lifespan(app: FastAPI):
    token = service_token()
    uri = os.environ.get("NEO4J_URI", "bolt://neo4j:7687")
    user = os.environ.get("NEO4J_USER", "neo4j")
    password = os.environ.get("NEO4J_PASSWORD", "")
    if not password:
        raise RuntimeError("NEO4J_PASSWORD must be configured")
    openrouter_key = os.environ.get("OPENROUTER_API_KEY", "")
    base_url = os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
    if len(openrouter_key) < 12:
        raise RuntimeError("OPENROUTER_API_KEY must be configured for Graphiti extraction and embeddings")

    model = os.environ.get("GRAPHITI_LLM_MODEL", "recursive/flint-v1.0:free")
    embedding_model = os.environ.get("GRAPHITI_EMBEDDING_MODEL", "openai/text-embedding-3-small")
    embedding_dim = int(os.environ.get("GRAPHITI_EMBEDDING_DIM", "1536"))
    llm_config = LLMConfig(api_key=openrouter_key, model=model, small_model=model, base_url=base_url)
    llm_client = OpenAIGenericClient(config=llm_config)
    embedder = OpenAIEmbedder(config=OpenAIEmbedderConfig(
        api_key=openrouter_key,
        base_url=base_url,
        embedding_model=embedding_model,
        embedding_dim=embedding_dim,
    ))
    graphiti = Graphiti(
        uri,
        user,
        password,
        llm_client=llm_client,
        embedder=embedder,
        cross_encoder=OpenAIRerankerClient(client=llm_client, config=llm_config),
    )
    app.state.graphiti = graphiti
    app.state.service_token = token
    try:
        await graphiti.build_indices_and_constraints()
        yield
    finally:
        await graphiti.close()


app = FastAPI(title="Space Mango Context Gateway adapter", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


@app.get("/health", dependencies=[Depends(require_service_token)])
async def health() -> dict[str, bool]:
    return {"ok": True}


@app.post("/v1/context/search", dependencies=[Depends(require_service_token)])
async def search_memory(body: SearchRequest) -> dict[str, list[dict[str, Any]]]:
    graphiti: Graphiti = app.state.graphiti
    try:
        edges = await graphiti.search(body.query, group_ids=[body.group_id], num_results=body.limit)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Graph search unavailable") from exc
    results: list[dict[str, Any]] = []
    for edge in edges:
        episode_ids = getattr(edge, "episodes", None) or []
        episode_id = next((value for value in episode_ids if isinstance(value, str) and EPISODE_ID.fullmatch(value)), None)
        fact = getattr(edge, "fact", None)
        if not episode_id or not isinstance(fact, str):
            continue
        results.append({
            "fact": fact[:1600],
            "episode_id": episode_id,
            "valid_at": iso(getattr(edge, "valid_at", None)),
            "invalid_at": iso(getattr(edge, "invalid_at", None)),
        })
        if len(results) >= body.limit:
            break
    return {"results": results}


@app.post("/v1/context/episodes", dependencies=[Depends(require_service_token)])
async def add_memory(body: EpisodeRequest) -> dict[str, str]:
    graphiti: Graphiti = app.state.graphiti
    project_principle = body.kind == "project_principle"
    description = "Automatically curated Space Mango project principle" if project_principle else "Explicitly user-saved context"
    try:
        existing = await EpisodicNode.get_by_uuid(graphiti.driver, body.episode_id)
    except Exception:
        existing = None
    if existing is not None:
        if existing.group_id != body.group_id or existing.content != body.content or getattr(existing, "source_description", "") != description:
            raise HTTPException(status_code=409, detail="Episode identifier is already bound to different context")
        return {"episode_id": body.episode_id}
    episode_name = "Space Mango project principle" if project_principle else "User-saved Space Mango context"
    reference_time = datetime.now(timezone.utc)
    episode = EpisodicNode(
        uuid=body.episode_id,
        name=episode_name,
        group_id=body.group_id,
        labels=[],
        source=EpisodeType.text,
        source_description=description,
        content=body.content,
        created_at=reference_time,
        valid_at=reference_time,
    )
    seeded = False
    try:
        await episode.save(graphiti.driver)
        seeded = True
        await graphiti.add_episode(
            name=episode_name,
            episode_body=body.content,
            source_description=description,
            reference_time=reference_time,
            source=EpisodeType.text,
            group_id=body.group_id,
            uuid=body.episode_id,
            custom_extraction_instructions=(
                "Extract only durable product and software-development principles from this concise statement. "
                "Keep them scoped to this user's Space Mango project. Do not infer personal facts or permissions."
                if project_principle else None
            ),
        )
    except Exception as exc:
        logger.warning(
            "Graph write unavailable (error_type=%s, status_code=%s)",
            type(exc).__name__,
            getattr(exc, "status_code", None),
        )
        if seeded:
            try:
                await graphiti.remove_episode(body.episode_id)
            except Exception as cleanup_error:
                logger.warning("Failed to remove incomplete Graphiti episode (error_type=%s)", type(cleanup_error).__name__)
        raise HTTPException(status_code=503, detail="Graph write unavailable") from exc
    return {"episode_id": body.episode_id}


@app.post("/v1/context/episodes/list", dependencies=[Depends(require_service_token)])
async def list_memories(body: ListRequest) -> dict[str, list[dict[str, Any]]]:
    graphiti: Graphiti = app.state.graphiti
    try:
        episodes = await graphiti.retrieve_episodes(
            reference_time=datetime.now(timezone.utc),
            last_n=50 if body.kind != "all" else body.limit,
            group_ids=[body.group_id],
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Saved context unavailable") from exc
    result = []
    for episode in episodes:
        if not isinstance(episode.uuid, str) or not EPISODE_ID.fullmatch(episode.uuid):
            continue
        kind = "project_principle" if getattr(episode, "source_description", "") == "Automatically curated Space Mango project principle" else "user_context"
        if body.kind != "all" and kind != body.kind:
            continue
        result.append({
            "episode_id": episode.uuid,
            "content": (episode.content or "")[:4000],
            "kind": kind,
            "created_at": iso(getattr(episode, "created_at", None)),
        })
        if len(result) >= body.limit:
            break
    return {"episodes": result}


@app.delete("/v1/context/episodes/{episode_id}", dependencies=[Depends(require_service_token)])
async def delete_memory(
    episode_id: Annotated[str, Path(pattern=EPISODE_ID.pattern)],
    body: DeleteRequest,
) -> dict[str, bool]:
    graphiti: Graphiti = app.state.graphiti
    try:
        episode = await EpisodicNode.get_by_uuid(graphiti.driver, episode_id)
    except Exception as exc:
        raise HTTPException(status_code=404, detail="Memory episode not found") from exc
    if episode.group_id != body.group_id:
        raise HTTPException(status_code=404, detail="Memory episode not found")
    try:
        await graphiti.remove_episode(episode_id)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Graph deletion unavailable") from exc
    return {"deleted": True}
