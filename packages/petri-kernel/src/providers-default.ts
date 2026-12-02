import type {
  BlockErrorPatch,
  BlockPatch,
  ContextBundle,
  FeatureFlag,
  InterruptCard,
  PlanTier,
} from './contracts.js';
import type {
  AssetCatalogRecord,
  AuthzProvider,
  ComputeHydrateInput,
  ComputeRunner,
  EntitlementGate,
  FeatureCheckResult,
  OntologyProvider,
  OntologyResolveInput,
  PetriStoreAdapter,
  SpaceBlockRecord,
  SpaceEventRecord,
  SpaceReadAuthorization,
} from './interfaces.js';

export type ConnectorFn = (
  connectorId: string,
  params: Record<string, unknown>,
  signal: AbortSignal
) => Promise<Record<string, unknown>>;

export interface ReadOnlyConnectorRunnerOptions {
  connectors?: Record<string, ConnectorFn> | ConnectorFn;
  slaMs?: number;
}

const ACCESS_RANK: Record<string, number> = {
  none: 0,
  view: 1,
  use: 2,
  shape: 3,
};

function isCardAccessible(access: string | undefined, minAccess = 'view'): boolean {
  return (ACCESS_RANK[access ?? 'none'] ?? 0) >= (ACCESS_RANK[minAccess] ?? 1);
}

/**
 * Default catalog-backed ontology provider that checks `asset_catalog` and `board_lineage`.
 * Emits an `InterruptCard` when competing active definitions share a `competingGroupKey`.
 */
export class CatalogOntologyProvider implements OntologyProvider {
  private readonly store: PetriStoreAdapter;

  constructor(options: { store: PetriStoreAdapter }) {
    this.store = options.store;
  }

  async resolveContext(input: OntologyResolveInput): Promise<ContextBundle | InterruptCard> {
    const terms = [
      ...input.activeEntityIds,
      ...input.utterance
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter((w) => w.length >= 3),
    ];
    const assets =
      (await this.store.queryAssetCatalog?.({
        tenantId: input.envelope.tenantId,
        spaceId: input.envelope.spaceId,
        terms,
      })) ?? [];

    const byGroup = new Map<string, AssetCatalogRecord[]>();
    for (const asset of assets) {
      if (!asset.competingGroupKey) continue;
      const group = byGroup.get(asset.competingGroupKey) ?? [];
      group.push(asset);
      byGroup.set(asset.competingGroupKey, group);
    }

    const resolvedAssets: AssetCatalogRecord[] = [];
    const handledGroups = new Set<string>();

    for (const [groupKey, groupAssets] of byGroup.entries()) {
      const distinctByHash = new Map<string, AssetCatalogRecord>();
      for (const a of groupAssets) {
        if (!distinctByHash.has(a.definitionHash)) distinctByHash.set(a.definitionHash, a);
      }
      if (distinctByHash.size > 1) {
        const chosen = input.selectedOptionId
          ? groupAssets.find(
              (a) => a.assetId === input.selectedOptionId || a.definitionHash === input.selectedOptionId
            )
          : undefined;
        if (!chosen) {
          return {
            ...input.envelope,
            kind: 'interrupt_card',
            reason: 'competing_definitions',
            competingGroupKey: groupKey,
            options: Array.from(distinctByHash.values()).map((a) => ({
              optionId: a.assetId,
              label: a.canonicalName,
              description:
                typeof a.definitionJson?.description === 'string'
                  ? a.definitionJson.description
                  : `Choose this ${a.canonicalName} definition`,
            })),
          };
        }
        resolvedAssets.push(chosen);
        handledGroups.add(groupKey);
      }
    }

    for (const asset of assets) {
      if (asset.competingGroupKey && handledGroups.has(asset.competingGroupKey)) continue;
      resolvedAssets.push(asset);
    }

    const lineage = input.envelope.spaceId
      ? ((await this.store.listBoardLineage?.(input.envelope.spaceId)) ?? [])
      : [];

    const membership = input.envelope.spaceId
      ? ((await this.store.getSpaceMembership?.({
          spaceId: input.envelope.spaceId,
          userId: input.envelope.actorId,
        })) ?? null)
      : null;

    let allowedCardIds: string[] | null = null;
    if (membership && membership.role !== 'owner' && input.envelope.spaceId) {
      const perms =
        (await this.store.listCardPermissions?.({
          spaceId: input.envelope.spaceId,
          role: membership.role,
        })) ?? [];
      allowedCardIds = perms.filter((p) => isCardAccessible(p.access, 'view')).map((p) => p.cardId);
    }

    return {
      ...input.envelope,
      kind: 'context_bundle',
      activeFilters: input.activeFilters ?? {},
      resolvedAssets: resolvedAssets.map((a) => ({
        assetId: a.assetId,
        canonicalName: a.canonicalName,
        definitionHash: a.definitionHash,
        providerSource: a.providerSource,
      })),
      lineageEdges: lineage.map((l) => ({
        blockId: l.blockId,
        assetId: l.assetId,
        transformRef: l.transformRef,
      })),
      rebacScope: {
        role: membership?.role ?? 'member',
        allowedCardIds,
      },
    };
  }
}

/**
 * Sandboxed read-only connector runner with 3s default SLA and plain-English error mapping.
 */
export class ReadOnlyConnectorRunner implements ComputeRunner {
  private readonly connectors: Record<string, ConnectorFn> | ConnectorFn;
  private readonly slaMs: number;

  constructor(options: ReadOnlyConnectorRunnerOptions | Record<string, ConnectorFn> | ConnectorFn = {}) {
    if (typeof options === 'function') {
      this.connectors = options;
      this.slaMs = 3000;
    } else if ('connectors' in options || 'slaMs' in options) {
      const opts = options as ReadOnlyConnectorRunnerOptions;
      this.connectors = opts.connectors ?? {};
      this.slaMs = opts.slaMs ?? 3000;
    } else {
      this.connectors = options as Record<string, ConnectorFn>;
      this.slaMs = 3000;
    }
  }

  async hydrateBlock(input: ComputeHydrateInput): Promise<BlockPatch | BlockErrorPatch> {
    const connectorId =
      typeof input.skeletonProps.connectorId === 'string' && input.skeletonProps.connectorId
        ? input.skeletonProps.connectorId
        : 'default';
    const params =
      input.skeletonProps.params && typeof input.skeletonProps.params === 'object'
        ? (input.skeletonProps.params as Record<string, unknown>)
        : input.skeletonProps;

    const ac = new AbortController();
    const timer = setTimeout(
      () => ac.abort(Object.assign(new Error('Connector timed out'), { name: 'TimeoutError' })),
      this.slaMs
    );
    const signal = ac.signal;
    try {
      const fn =
        typeof this.connectors === 'function'
          ? this.connectors
          : this.connectors[connectorId] ?? this.connectors['*'] ?? this.connectors.default;

      let payload: Record<string, unknown>;
      if (fn) {
        payload = await Promise.race([
          fn(connectorId, params, signal),
          new Promise<never>((_, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(signal.reason ?? Object.assign(new Error('Timeout'), { name: 'TimeoutError' })),
              { once: true }
            );
          }),
        ]);
      } else if (typeof this.connectors === 'object' && Object.keys(this.connectors).length > 0 && connectorId !== 'default') {
        throw new Error(`Connector '${connectorId}' is not registered`);
      } else {
        payload = {
          rows: Array.isArray(input.skeletonProps.rows) ? input.skeletonProps.rows : [],
          summary: 'Ready',
        };
      }

      const dataRef =
        payload.dataRef && typeof payload.dataRef === 'object'
          ? (payload.dataRef as BlockPatch['dataRef'])
          : null;
      const { dataRef: _ignored, ...restProps } = payload;

      return {
        ...input.envelope,
        kind: 'block_patch',
        blockId: input.blockId,
        expectedVersion: input.expectedVersion,
        props: {
          ...input.skeletonProps,
          ...restProps,
          loading: false,
        },
        dataRef,
        provenance: {
          connectorId,
          hydratedAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      const e = err as { status?: number; statusCode?: number; code?: string; name?: string; message?: string };
      const isForbidden =
        e?.status === 403 ||
        e?.statusCode === 403 ||
        e?.code === 'FORBIDDEN' ||
        e?.code === 'CONNECTOR_FORBIDDEN' ||
        /\b403\b|forbidden/i.test(String(e?.message ?? ''));
      const isTimeout =
        signal.aborted ||
        e?.name === 'AbortError' ||
        e?.name === 'TimeoutError' ||
        e?.code === 'ETIMEDOUT' ||
        e?.code === 'TRANSITION_TIMEOUT';

      if (isForbidden) {
        return {
          ...input.envelope,
          kind: 'block_error_patch',
          blockId: input.blockId,
          errorCode: 'CONNECTOR_FORBIDDEN',
          userMessage: 'Access to this data source was denied. Please check permissions and try again.',
          retryable: false,
        };
      }
      if (isTimeout) {
        return {
          ...input.envelope,
          kind: 'block_error_patch',
          blockId: input.blockId,
          errorCode: 'TRANSITION_TIMEOUT',
          userMessage: 'This item took longer than expected to load. Please try again in a moment.',
          retryable: true,
        };
      }
      return {
        ...input.envelope,
        kind: 'block_error_patch',
        blockId: input.blockId,
        errorCode: 'CONNECTOR_FAILED',
        userMessage: 'We could not reach that data source right now. Please try again in a moment.',
        retryable: true,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Dynamic ReBAC authorization provider checking membership, card permissions, and grants on every call.
 */
export class PostgresRebacAuthzProvider implements AuthzProvider {
  private readonly store: PetriStoreAdapter;

  constructor(options: { store: PetriStoreAdapter }) {
    this.store = options.store;
  }

  async authorizeSpaceRead(
    actorId: string,
    _tenantId: string,
    spaceId: string
  ): Promise<SpaceReadAuthorization> {
    const membership = await this.store.getSpaceMembership?.({ spaceId, userId: actorId });
    if (membership) {
      if (membership.role === 'owner') {
        return { allowed: true, role: 'owner', allowedCardIds: null };
      }
      const perms = (await this.store.listCardPermissions?.({ spaceId, role: membership.role })) ?? [];
      const allowedCardIds = perms
        .filter((p) => isCardAccessible(p.access, 'view'))
        .map((p) => p.cardId);
      return { allowed: true, role: membership.role, allowedCardIds };
    }

    const grant = await this.store.getContextGrant?.({ spaceId, recipientUserId: actorId });
    if (
      grant &&
      grant.revokedAt === null &&
      grant.ownerShareEnabled &&
      grant.recipientAssistantEnabled
    ) {
      const perms = (await this.store.listCardPermissions?.({ spaceId, role: 'viewer' })) ?? [];
      const allowedCardIds = perms
        .filter((p) => isCardAccessible(p.access, 'view'))
        .map((p) => p.cardId);
      return { allowed: true, role: 'grant_viewer', allowedCardIds };
    }

    return { allowed: false, role: 'none', allowedCardIds: [] };
  }

  async filterBlocksForRecipient(
    actorId: string,
    tenantId: string,
    spaceId: string,
    blocks: SpaceBlockRecord[]
  ): Promise<SpaceBlockRecord[]> {
    const auth = await this.authorizeSpaceRead(actorId, tenantId, spaceId);
    if (!auth.allowed) return [];
    const live = blocks.filter((b) => !b.tombstone);
    if (auth.allowedCardIds === null) return live;
    const allowedSet = new Set(auth.allowedCardIds);
    return live.filter((b) => b.cardId === null || allowedSet.has(b.cardId));
  }

  async filterEventForRecipient(
    actorId: string,
    tenantId: string,
    event: SpaceEventRecord,
    authScope?: SpaceReadAuthorization
  ): Promise<SpaceEventRecord | null> {
    const auth = authScope ?? await this.authorizeSpaceRead(actorId, tenantId, event.spaceId);
    if (!auth.allowed) return null;
    if (auth.allowedCardIds === null) return event;

    const allowedSet = new Set(auth.allowedCardIds);
    let cardId =
      typeof event.payloadJson?.cardId === 'string' ? event.payloadJson.cardId : null;
    if (!cardId && event.targetBlockId) {
      const block = await this.store.getBlock(event.spaceId, event.targetBlockId);
      cardId = block?.cardId ?? null;
    }
    if (cardId !== null && !allowedSet.has(cardId)) return null;
    return event;
  }

  async authorizeAdminAction(
    actorId: string,
    _tenantId: string,
    spaceId: string,
    _action: string
  ): Promise<boolean> {
    const membership = await this.store.getSpaceMembership?.({ spaceId, userId: actorId });
    return membership?.role === 'owner';
  }
}

/**
 * Plan-tier entitlement gate backed by `tenant_entitlements`.
 */
export class DefaultEntitlementGate implements EntitlementGate {
  private readonly store: PetriStoreAdapter;

  constructor(options: { store: PetriStoreAdapter }) {
    this.store = options.store;
  }

  async checkFeature(
    tenantId: string,
    _actorId: string,
    feature: FeatureFlag
  ): Promise<FeatureCheckResult> {
    const record = await this.store.getTenantEntitlement?.(tenantId);
    const planTier: PlanTier = record?.planTier ?? 'free';

    const tierAllows =
      feature === 'core_spaces' ||
      (feature === 'serverless_notebooks' && (planTier === 'pro' || planTier === 'enterprise')) ||
      (feature === 'nvidia_auto_ontology' && planTier === 'enterprise');

    const allowed = tierAllows || record?.featuresJson?.[feature] === true;
    if (allowed) {
      return { allowed: true, planTier };
    }

    const requiredTier: 'pro' | 'enterprise' =
      feature === 'nvidia_auto_ontology' ? 'enterprise' : 'pro';

    return {
      allowed: false,
      planTier,
      upgradeCard: {
        kind: 'upgrade_required_card',
        feature,
        requiredTier,
        title: requiredTier === 'enterprise' ? 'Enterprise plan required' : 'Pro plan required',
        message:
          requiredTier === 'enterprise'
            ? 'Automatic data discovery is included on the Enterprise plan. Upgrade your workspace plan to continue.'
            : 'Advanced data analysis is included on the Pro plan. Upgrade your workspace plan to continue.',
      },
    };
  }
}
