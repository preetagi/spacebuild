import {
  pgTable,
  serial,
  bigserial,
  bigint,
  text,
  integer,
  boolean,
  numeric,
  date,
  uuid,
  jsonb,
  timestamp,
  primaryKey,
  uniqueIndex,
  index,
  foreignKey,
  check,
  customType,
} from "drizzle-orm/pg-core";
import { sql, type SQL } from "drizzle-orm";

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

// ============================================================================
// 0. users (Firebase Auth -> Cloud SQL user profile & deterministic actor UUID)
// ============================================================================
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    uid: text("uid").notNull().unique(),
    actorUuid: uuid("actor_uuid").notNull().unique(),
    email: text("email"),
    displayName: text("display_name"),
    photoUrl: text("photo_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("users_email_idx").on(table.email)]
);

// ============================================================================
// 1. tenants
// ============================================================================
export const tenants = pgTable(
  "tenants",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('ten_', replace(gen_random_uuid()::text, '-', ''))`),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    ownerUserId: uuid("owner_user_id").notNull(),
    planTier: text("plan_tier").notNull().default("free"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("tenants_owner_user_id_idx").on(table.ownerUserId)]
);

// ============================================================================
// 2. spaces
// ============================================================================
export const spaces = pgTable(
  "spaces",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('spc_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    icon: text("icon").notNull().default("sparkles"),
    theme: text("theme").notNull().default("mango"),
    publishedRevisionId: text("published_revision_id"),
    draftRevisionId: text("draft_revision_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("spaces_tenant_id_idx").on(table.tenantId),
    index("spaces_created_by_idx").on(table.createdBy),
    index("spaces_published_revision_id_idx").on(table.publishedRevisionId),
    index("spaces_draft_revision_id_idx").on(table.draftRevisionId),
  ]
);

// ============================================================================
// 3. space_revisions
// ============================================================================
export const spaceRevisions = pgTable(
  "space_revisions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('rev_', replace(gen_random_uuid()::text, '-', ''))`),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    status: text("status").notNull().default("draft"),
    documentJson: jsonb("document_json").notNull(),
    createdBy: uuid("created_by").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("space_revisions_space_id_revision_number_uidx").on(
      table.spaceId,
      table.revisionNumber
    ),
    index("space_revisions_space_id_status_idx").on(table.spaceId, table.status),
    index("space_revisions_created_by_idx").on(table.createdBy),
  ]
);

// ============================================================================
// 4. space_members
// ============================================================================
export const spaceMembers = pgTable(
  "space_members",
  {
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    role: text("role").notNull(),
    invitedBy: uuid("invited_by"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.userId] }),
    index("space_members_user_id_space_id_idx").on(table.userId, table.spaceId),
    index("space_members_invited_by_idx").on(table.invitedBy),
  ]
);

// ============================================================================
// 5. card_permissions
// ============================================================================
export const cardPermissions = pgTable(
  "card_permissions",
  {
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    cardId: text("card_id").notNull(),
    role: text("role").notNull(),
    access: text("access").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.cardId, table.role] }),
    index("card_permissions_space_id_role_idx").on(table.spaceId, table.role),
  ]
);

// ============================================================================
// 6. share_links
// ============================================================================
export const shareLinks = pgTable(
  "share_links",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('shl_', replace(gen_random_uuid()::text, '-', ''))`),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    cardId: text("card_id"),
    tokenHash: text("token_hash").notNull().unique(),
    access: text("access").notNull(),
    remixable: boolean("remixable").notNull().default(false),
    requiresAuth: boolean("requires_auth").notNull().default(true),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    maxUses: integer("max_uses"),
    useCount: integer("use_count").notNull().default(0),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("share_links_space_id_idx").on(table.spaceId),
    index("share_links_created_by_idx").on(table.createdBy),
  ]
);

// ============================================================================
// 7. space_entities
// ============================================================================
export const spaceEntities = pgTable(
  "space_entities",
  {
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    slug: text("slug").notNull(),
    schemaJson: jsonb("schema_json").notNull(),
    schemaVersion: integer("schema_version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.entityId] }),
    index("space_entities_space_id_slug_idx").on(table.spaceId, table.slug),
  ]
);

// ============================================================================
// 8. space_records
// ============================================================================
export const spaceRecords = pgTable(
  "space_records",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('rec_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    valuesJson: jsonb("values_json").notNull().default({}),
    retainedValues: jsonb("retained_values").notNull().default({}),
    recordVersion: integer("record_version").notNull().default(1),
    archived: boolean("archived").notNull().default(false),
    dueAt: timestamp("due_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.spaceId, table.entityId],
      foreignColumns: [spaceEntities.spaceId, spaceEntities.entityId],
      name: "space_records_space_entity_fkey",
    }).onDelete("cascade"),
    index("space_records_space_id_entity_id_idx").on(table.spaceId, table.entityId),
    index("space_records_active_lookup_idx")
      .on(table.spaceId, table.entityId, table.updatedAt)
      .where(sql`${table.archived} = false`),
    index("space_records_tenant_space_entity_idx")
      .on(table.tenantId, table.spaceId, table.entityId)
      .where(sql`${table.archived} = false`),
    index("space_records_tenant_due_at_idx")
      .on(table.tenantId, table.dueAt)
      .where(sql`NOT ${table.archived} AND ${table.dueAt} IS NOT NULL`),
    index("space_records_space_due_at_idx")
      .on(table.spaceId, table.dueAt)
      .where(sql`NOT ${table.archived} AND ${table.dueAt} IS NOT NULL`),
    index("space_records_created_by_idx").on(table.createdBy),
    index("space_records_updated_by_idx").on(table.updatedBy),
  ]
);

// ============================================================================
// 9. card_reactions
// ============================================================================
export const cardReactions = pgTable(
  "card_reactions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('rxn_', replace(gen_random_uuid()::text, '-', ''))`),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    cardId: text("card_id").notNull(),
    recordId: text("record_id").references(() => spaceRecords.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("card_reactions_space_id_card_id_idx").on(table.spaceId, table.cardId),
    index("card_reactions_record_id_idx").on(table.recordId),
    index("card_reactions_user_id_idx").on(table.userId),
  ]
);

// ============================================================================
// 10. user_desk_state
// ============================================================================
export const userDeskState = pgTable(
  "user_desk_state",
  {
    userId: uuid("user_id").notNull(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    openCardIds: text("open_card_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    minimizedCardIds: text("minimized_card_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    activeViewMap: jsonb("active_view_map").notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.spaceId] }),
    index("user_desk_state_space_id_idx").on(table.spaceId),
  ]
);

// ============================================================================
// 11. nebula_threads
// ============================================================================
export const nebulaThreads = pgTable(
  "nebula_threads",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('thr_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    ownerUserId: uuid("owner_user_id").notNull(),
    scope: text("scope").notNull(),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New Chat"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("nebula_threads_tenant_id_idx").on(table.tenantId),
    index("nebula_threads_owner_user_id_idx").on(table.ownerUserId, table.updatedAt),
    index("nebula_threads_space_id_idx").on(table.spaceId),
  ]
);

// ============================================================================
// 12. nebula_messages
// ============================================================================
export const nebulaMessages = pgTable(
  "nebula_messages",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('msg_', replace(gen_random_uuid()::text, '-', ''))`),
    threadId: text("thread_id")
      .notNull()
      .references(() => nebulaThreads.id, { onDelete: "cascade" }),
    sequence: bigint("sequence", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    role: text("role").notNull(),
    authorUserId: uuid("author_user_id"),
    activeSpaceId: text("active_space_id").references(() => spaces.id, { onDelete: "set null" }),
    openCardIds: text("open_card_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    contextSnapshotHash: text("context_snapshot_hash"),
    content: text("content").notNull(),
    openuiBlocks: jsonb("openui_blocks"),
    blocksJson: jsonb("blocks_json").notNull().default([]),
    parentMessageId: text("parent_message_id"),
    turnId: text("turn_id"),
    status: text("status").notNull().default("completed"),
    revision: integer("revision").notNull().default(1),
    clientId: text("client_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("nebula_messages_thread_id_sequence_uidx").on(table.threadId, table.sequence),
    uniqueIndex("nebula_messages_thread_client_id_uidx")
      .on(table.threadId, table.clientId)
      .where(sql`${table.clientId} IS NOT NULL`),
    index("nebula_messages_thread_id_sequence_idx").on(table.threadId, table.sequence),
    index("nebula_messages_author_user_id_idx").on(table.authorUserId),
    index("nebula_messages_active_space_id_idx").on(table.activeSpaceId),
    index("nebula_messages_parent_message_id_idx").on(table.parentMessageId),
    index("nebula_messages_turn_id_idx")
      .on(table.turnId)
      .where(sql`${table.turnId} IS NOT NULL`),
  ]
);

// ============================================================================
// 13. tasks
// ============================================================================
export const tasks = pgTable(
  "tasks",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('tsk_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("pending"),
    ruleId: text("rule_id"),
    approverRole: text("approver_role"),
    payloadJson: jsonb("payload_json").notNull().default({}),
    idempotencyKey: text("idempotency_key").unique(),
    requestedBy: uuid("requested_by").notNull(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    receiptJson: jsonb("receipt_json"),
    progressStage: text("progress_stage").default("queued"),
    agentIcon: text("agent_icon").default("constellation"),
    contextSnapshot: jsonb("context_snapshot").notNull().default({}),
    dependsOnTaskId: text("depends_on_task_id"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("tasks_tenant_id_idx").on(table.tenantId),
    index("tasks_space_id_status_idx").on(table.spaceId, table.status),
    index("tasks_requested_by_idx").on(table.requestedBy),
    index("tasks_decided_by_idx").on(table.decidedBy),
    index("tasks_depends_on_task_id_idx").on(table.dependsOnTaskId),
    index("tasks_lease_expires_at_idx")
      .on(table.leaseExpiresAt)
      .where(sql`${table.status} = 'running'`),
  ]
);

// ============================================================================
// 15. memory_episodes
// ============================================================================
export const memoryEpisodes = pgTable(
  "memory_episodes",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('mem_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    kind: text("kind").notNull(),
    content: text("content").notNull(),
    graphitiStatus: text("graphiti_status").notNull().default("pending"),
    embedding: jsonb("embedding"),
    supersededById: text("superseded_by_id"),
    searchTsv: tsvector("search_tsv").generatedAlwaysAs(
      (): SQL => sql`to_tsvector('english', ${memoryEpisodes.content})`
    ),
    validFrom: timestamp("valid_from", { withTimezone: true }).defaultNow().notNull(),
    validTo: timestamp("valid_to", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("memory_episodes_tenant_id_idx").on(table.tenantId),
    index("memory_episodes_space_id_idx").on(table.spaceId),
    index("memory_episodes_user_id_created_at_idx").on(table.userId, table.createdAt),
    index("memory_episodes_search_tsv_idx").using("gin", table.searchTsv),
  ]
);

// ============================================================================
// 16. memory_edges
// ============================================================================
export const memoryEdges = pgTable(
  "memory_edges",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('edge_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    subject: text("subject").notNull(),
    relation: text("relation").notNull(),
    object: text("object").notNull(),
    episodeId: text("episode_id").references(() => memoryEpisodes.id, { onDelete: "set null" }),
    validFrom: timestamp("valid_from", { withTimezone: true }).defaultNow().notNull(),
    validTo: timestamp("valid_to", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("memory_edges_tenant_user_idx").on(table.tenantId, table.userId),
    index("memory_edges_user_subject_idx").on(table.userId, table.subject),
    index("memory_edges_user_valid_to_idx").on(table.userId, table.validTo),
    index("memory_edges_episode_id_idx").on(table.episodeId),
  ]
);

// ============================================================================
// 17. space_docs
// ============================================================================
export const spaceDocs = pgTable(
  "space_docs",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('doc_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    cardId: text("card_id"),
    title: text("title").notNull().default("Untitled Document"),
    docJson: jsonb("doc_json")
      .notNull()
      .default({ type: "doc", content: [] }),
    markdownCache: text("markdown_cache").notNull().default(""),
    searchTsv: tsvector("search_tsv").generatedAlwaysAs(
      (): SQL =>
        sql`to_tsvector('english', coalesce(${spaceDocs.title}, '') || ' ' || coalesce(${spaceDocs.markdownCache}, ''))`
    ),
    recordVersion: integer("record_version").notNull().default(1),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("space_docs_space_id_idx").on(table.spaceId),
    index("space_docs_space_card_idx").on(table.spaceId, table.cardId),
    index("space_docs_tenant_id_idx").on(table.tenantId),
    index("space_docs_search_tsv_idx").using("gin", table.searchTsv),
  ]
);

// ============================================================================
// 18. ai_usage_ledger
// ============================================================================
export const aiUsageLedger = pgTable(
  "ai_usage_ledger",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('usg_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    purpose: text("purpose").notNull(),
    model: text("model").notNull(),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    costMicrocents: bigint("cost_microcents", { mode: "number" }).notNull().default(0),
    ttftMs: integer("ttft_ms"),
    totalMs: integer("total_ms"),
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    modelUsed: text("model_used"),
    fallbackCount: integer("fallback_count").default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ai_usage_ledger_tenant_id_created_at_idx").on(table.tenantId, table.createdAt),
    index("ai_usage_ledger_space_id_created_at_idx").on(table.spaceId, table.createdAt),
    index("ai_usage_ledger_user_id_idx").on(table.userId),
    index("ai_usage_ledger_ttft_created_idx")
      .on(table.createdAt)
      .where(sql`${table.ttftMs} IS NOT NULL`),
    index("ai_usage_ledger_model_used_created_idx")
      .on(table.modelUsed, table.createdAt)
      .where(sql`${table.modelUsed} IS NOT NULL`),
  ]
);

// ============================================================================
// 19. audit_logs
// ============================================================================
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('aud_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "set null" }),
    actorUserId: uuid("actor_user_id"),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    metadataJson: jsonb("metadata_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("audit_logs_tenant_id_created_at_idx").on(table.tenantId, table.createdAt),
    index("audit_logs_space_id_created_at_idx").on(table.spaceId, table.createdAt),
    index("audit_logs_actor_user_id_idx").on(table.actorUserId),
  ]
);

// ============================================================================
// 20. v3_subagent_jobs
// ============================================================================
export const v3SubagentJobs = pgTable(
  "v3_subagent_jobs",
  {
    id: text("id").primaryKey(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "set null" }),
    kind: text("kind").notNull().default("builder_subagent"),
    status: text("status").notNull().default("running"),
    progressStage: text("progress_stage").notNull().default("planning"),
    agentIcon: text("agent_icon").notNull().default("constellation"),
    title: text("title"),
    payloadJson: jsonb("payload_json").notNull().default({}),
    contextSnapshot: jsonb("context_snapshot").notNull().default({}),
    resultJson: jsonb("result_json"),
    receiptJson: jsonb("receipt_json"),
    errorText: text("error_text"),
    dependsOnTaskId: text("depends_on_task_id"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    threadId: text("thread_id"),
    messageId: text("message_id"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    repairCount: integer("repair_count").default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("v3_subagent_jobs_user_status_idx").on(table.userId, table.status, table.updatedAt),
    index("v3_subagent_jobs_space_idx").on(table.spaceId),
    index("v3_subagent_jobs_thread_id_idx")
      .on(table.threadId)
      .where(sql`${table.threadId} IS NOT NULL`),
    index("v3_subagent_jobs_message_id_idx")
      .on(table.messageId)
      .where(sql`${table.messageId} IS NOT NULL`),
    index("v3_subagent_jobs_ready_at_idx")
      .on(table.readyAt)
      .where(sql`${table.readyAt} IS NOT NULL`),
  ]
);

// ============================================================================
// 21. home_pins
// ============================================================================
export const homePins = pgTable(
  "home_pins",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('pin_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    cardId: text("card_id").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("home_pins_user_space_card_uidx").on(table.userId, table.spaceId, table.cardId),
    index("home_pins_user_position_idx").on(table.userId, table.position, table.createdAt),
    index("home_pins_tenant_id_idx").on(table.tenantId),
    index("home_pins_space_id_idx").on(table.spaceId),
  ]
);

// ============================================================================
// 22. space_polls & space_poll_votes
// ============================================================================
export const spacePolls = pgTable(
  "space_polls",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('pol_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    cardId: text("card_id"),
    threadId: text("thread_id"),
    question: text("question").notNull(),
    optionsJson: jsonb("options_json").notNull().default([]),
    allowMultiple: boolean("allow_multiple").notNull().default(false),
    anonymous: boolean("anonymous").notNull().default(false),
    status: text("status").notNull().default("open"),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => [
    index("space_polls_space_id_created_at_idx").on(table.spaceId, table.createdAt),
    index("space_polls_tenant_id_idx").on(table.tenantId),
    index("space_polls_card_id_idx")
      .on(table.spaceId, table.cardId)
      .where(sql`${table.cardId} IS NOT NULL`),
    index("space_polls_thread_id_idx")
      .on(table.threadId)
      .where(sql`${table.threadId} IS NOT NULL`),
  ]
);

export const spacePollVotes = pgTable(
  "space_poll_votes",
  {
    pollId: text("poll_id")
      .notNull()
      .references(() => spacePolls.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    optionId: text("option_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pollId, table.userId, table.optionId] }),
    index("space_poll_votes_poll_option_idx").on(table.pollId, table.optionId),
    index("space_poll_votes_user_id_idx").on(table.userId),
  ]
);

// ============================================================================
// 23. rate_limits, user_daily_ai_spend, product_events
// ============================================================================
export const rateLimits = pgTable("rate_limits", {
  bucketKey: text("bucket_key").primaryKey(),
  tokens: numeric("tokens").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const userDailyAiSpend = pgTable(
  "user_daily_ai_spend",
  {
    userId: uuid("user_id").notNull(),
    utcDay: date("utc_day").notNull(),
    microcents: bigint("microcents", { mode: "number" }).notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.utcDay] })]
);

export const productEvents = pgTable(
  "product_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tenantId: text("tenant_id").notNull(),
    userId: uuid("user_id"),
    spaceId: text("space_id"),
    eventName: text("event_name").notNull(),
    propsJson: jsonb("props_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("product_events_tenant_event_created_idx").on(
      table.tenantId,
      table.eventName,
      table.createdAt
    ),
    index("product_events_space_created_idx")
      .on(table.spaceId, table.createdAt)
      .where(sql`${table.spaceId} IS NOT NULL`),
  ]
);

// ============================================================================
// 24. space_record_links (#7 Related records & typed links)
// ============================================================================
export const spaceRecordLinks = pgTable(
  "space_record_links",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('lnk_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    sourceEntityId: text("source_entity_id").notNull(),
    sourceRecordId: text("source_record_id")
      .notNull()
      .references(() => spaceRecords.id, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull(),
    targetEntityId: text("target_entity_id").notNull(),
    targetRecordId: text("target_record_id")
      .notNull()
      .references(() => spaceRecords.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("space_record_links_unique_edge_uidx").on(
      table.spaceId,
      table.sourceRecordId,
      table.fieldId,
      table.targetRecordId
    ),
    index("space_record_links_source_idx").on(table.spaceId, table.sourceRecordId, table.fieldId),
    index("space_record_links_target_idx").on(table.spaceId, table.targetRecordId),
  ]
);

// ============================================================================
// 25. space_record_attachments (#8 Private record attachments)
// ============================================================================
export const spaceRecordAttachments = pgTable(
  "space_record_attachments",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('att_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    recordId: text("record_id")
      .notNull()
      .references(() => spaceRecords.id, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull().default("attachments"),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key").notNull(),
    contentBase64: text("content_base64"),
    status: text("status").notNull().default("pending"),
    uploadedBy: uuid("uploaded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("space_record_attachments_record_idx").on(table.spaceId, table.recordId, table.status),
    index("space_record_attachments_space_quota_idx").on(table.spaceId, table.status),
  ]
);

// ============================================================================
// 26. space_calendar_rules & space_reminders (#10 Recurrence & reminders)
// ============================================================================
export const spaceCalendarRules = pgTable(
  "space_calendar_rules",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('cal_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    recordId: text("record_id")
      .notNull()
      .references(() => spaceRecords.id, { onDelete: "cascade" }),
    rrule: text("rrule").notNull(),
    timezone: text("timezone").notNull().default("UTC"),
    dtstartUtc: timestamp("dtstart_utc", { withTimezone: true }).notNull(),
    exceptionsJson: jsonb("exceptions_json").notNull().default([]),
    overridesJson: jsonb("overrides_json").notNull().default({}),
    version: integer("version").notNull().default(1),
    updatedBy: uuid("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("space_calendar_rules_space_record_uidx").on(table.spaceId, table.recordId),
    index("space_calendar_rules_space_idx").on(table.spaceId, table.entityId),
  ]
);

export const spaceReminders = pgTable(
  "space_reminders",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('rem_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    recordId: text("record_id")
      .notNull()
      .references(() => spaceRecords.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").notNull(),
    remindAtUtc: timestamp("remind_at_utc", { withTimezone: true }).notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    optIn: boolean("opt_in").notNull().default(true),
    status: text("status").notNull().default("scheduled"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("space_reminders_due_idx").on(table.spaceId, table.status, table.remindAtUtc),
    index("space_reminders_actor_idx").on(table.actorUserId, table.status),
  ]
);

// ============================================================================
// 27. space_record_comments (#13 Record activity & comments)
// ============================================================================
export const spaceRecordComments = pgTable(
  "space_record_comments",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('cmt_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    recordId: text("record_id")
      .notNull()
      .references(() => spaceRecords.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").notNull(),
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    moderationStatus: text("moderation_status").notNull().default("visible"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("space_record_comments_record_created_idx").on(
      table.spaceId,
      table.recordId,
      table.createdAt
    ),
  ]
);

// ============================================================================
// 28. space_review_schedules & space_review_history (#15 Spaced Review)
// ============================================================================
export const spaceReviewSchedules = pgTable(
  "space_review_schedules",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('rvs_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    recordId: text("record_id")
      .notNull()
      .references(() => spaceRecords.id, { onDelete: "cascade" }),
    scheduleVersion: integer("schedule_version").notNull().default(1),
    intervalDays: integer("interval_days").notNull().default(0),
    easeFactor: numeric("ease_factor").notNull().default("2.5"),
    repetitions: integer("repetitions").notNull().default(0),
    dueAtUtc: timestamp("due_at_utc", { withTimezone: true }).defaultNow().notNull(),
    lastReviewedAtUtc: timestamp("last_reviewed_at_utc", { withTimezone: true }),
    archived: boolean("archived").notNull().default(false),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("space_review_schedules_space_record_uidx").on(table.spaceId, table.recordId),
    index("space_review_schedules_due_idx").on(table.spaceId, table.archived, table.dueAtUtc),
  ]
);

export const spaceReviewHistory = pgTable(
  "space_review_history",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('rvh_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    recordId: text("record_id")
      .notNull()
      .references(() => spaceRecords.id, { onDelete: "cascade" }),
    scheduleVersion: integer("schedule_version").notNull().default(1),
    rating: integer("rating").notNull(),
    priorIntervalDays: integer("prior_interval_days").notNull(),
    nextIntervalDays: integer("next_interval_days").notNull(),
    priorEase: numeric("prior_ease").notNull(),
    nextEase: numeric("next_ease").notNull(),
    nextDueAtUtc: timestamp("next_due_at_utc", { withTimezone: true }).notNull(),
    reviewedBy: uuid("reviewed_by").notNull(),
    reviewedAtUtc: timestamp("reviewed_at_utc", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("space_review_history_record_idx").on(table.spaceId, table.recordId, table.reviewedAtUtc),
  ]
);

// ============================================================================
// 29. space_time_sessions (#16 Durable Time Tracker)
// ============================================================================
export const spaceTimeSessions = pgTable(
  "space_time_sessions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('tms_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    entityId: text("entity_id").notNull(),
    recordId: text("record_id").references(() => spaceRecords.id, { onDelete: "set null" }),
    actorUserId: uuid("actor_user_id").notNull(),
    status: text("status").notNull().default("active"),
    startedAtUtc: timestamp("started_at_utc", { withTimezone: true }).defaultNow().notNull(),
    stoppedAtUtc: timestamp("stopped_at_utc", { withTimezone: true }),
    elapsedSeconds: integer("elapsed_seconds").notNull().default(0),
    startIdempotencyKey: text("start_idempotency_key"),
    stopIdempotencyKey: text("stop_idempotency_key"),
    correctionSeconds: integer("correction_seconds"),
    correctionNote: text("correction_note"),
    correctedBy: uuid("corrected_by"),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("space_time_sessions_start_idem_uidx")
      .on(table.spaceId, table.startIdempotencyKey)
      .where(sql`${table.startIdempotencyKey} IS NOT NULL`),
    index("space_time_sessions_actor_status_idx").on(table.spaceId, table.actorUserId, table.status),
    index("space_time_sessions_record_idx").on(table.spaceId, table.recordId, table.startedAtUtc),
  ]
);

// ============================================================================
// 30. space_runtime_artifacts & space_runtime_runs (#17 Python Runtime)
// ============================================================================
export const spaceRuntimeArtifacts = pgTable(
  "space_runtime_artifacts",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('rta_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    version: integer("version").notNull().default(1),
    sourceCode: text("source_code").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    baseRevisionId: text("base_revision_id").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("space_runtime_artifacts_space_name_ver_uidx").on(
      table.spaceId,
      table.name,
      table.version
    ),
    index("space_runtime_artifacts_space_created_idx").on(table.spaceId, table.createdAt),
  ]
);

export const spaceRuntimeRuns = pgTable(
  "space_runtime_runs",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('rtr_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => spaceRuntimeArtifacts.id, { onDelete: "cascade" }),
    artifactVersion: integer("artifact_version").notNull(),
    baseRevisionId: text("base_revision_id").notNull(),
    requestedBy: uuid("requested_by").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    status: text("status").notNull().default("queued"),
    snapshotSha256: text("snapshot_sha256"),
    snapshotBytes: integer("snapshot_bytes").notNull().default(0),
    outputJson: jsonb("output_json"),
    diffJson: jsonb("diff_json"),
    diffHash: text("diff_hash"),
    approvalStatus: text("approval_status").notNull().default("none"),
    approvalTokenHash: text("approval_token_hash"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    snapshotExpiresAt: timestamp("snapshot_expires_at", { withTimezone: true }).notNull(),
    logsExpiresAt: timestamp("logs_expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("space_runtime_runs_space_status_idx").on(table.spaceId, table.status, table.createdAt),
    index("space_runtime_runs_requester_day_idx").on(table.requestedBy, table.createdAt),
  ]
);

// ============================================================================
// 31. Personal Nebula Assistant Tables (T2, T4, T5, T8, T10, T12, T17-T21)
//     System of record on Google Cloud SQL (PostgreSQL + Drizzle ORM)
// ============================================================================
export const nebulaRequests = pgTable(
  "nebula_requests",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('nreq_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").notNull(),
    clientRequestKey: text("client_request_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "set null" }),
    baseRevisionId: text("base_revision_id"),
    committedRevisionId: text("committed_revision_id"),
    intent: text("intent").notNull().default("answer"),
    status: text("status").notNull().default("queued"),
    promptText: text("prompt_text").notNull(),
    resultJson: jsonb("result_json"),
    errorJson: jsonb("error_json"),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("nebula_requests_actor_client_key_uidx").on(
      table.actorUserId,
      table.clientRequestKey
    ),
    index("nebula_requests_actor_created_idx").on(table.actorUserId, table.createdAt),
    index("nebula_requests_space_status_idx").on(table.spaceId, table.status),
  ]
);

export const nebulaJobs = pgTable(
  "nebula_jobs",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('njob_', replace(gen_random_uuid()::text, '-', ''))`),
    requestId: text("request_id")
      .notNull()
      .references(() => nebulaRequests.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").notNull(),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "set null" }),
    queueLane: text("queue_lane").notNull().default("interactive"),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("queued"),
    leaseOwner: text("lease_owner"),
    leaseGeneration: integer("lease_generation").notNull().default(0),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    attempt: integer("attempt").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).defaultNow().notNull(),
    dedupKey: text("dedup_key"),
    payloadJson: jsonb("payload_json").notNull().default({}),
    checkpointJson: jsonb("checkpoint_json").notNull().default({}),
    resultJson: jsonb("result_json"),
    errorText: text("error_text"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("nebula_jobs_dedup_key_uidx")
      .on(table.dedupKey)
      .where(sql`${table.dedupKey} IS NOT NULL`),
    index("nebula_jobs_lane_status_next_idx").on(table.queueLane, table.status, table.nextRunAt),
    index("nebula_jobs_request_idx").on(table.requestId),
    index("nebula_jobs_lease_exp_idx")
      .on(table.status, table.leaseExpiresAt)
      .where(sql`${table.status} IN ('leased', 'running')`),
  ]
);

export const nebulaRequestEvents = pgTable(
  "nebula_request_events",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('nevt_', replace(gen_random_uuid()::text, '-', ''))`),
    requestId: text("request_id")
      .notNull()
      .references(() => nebulaRequests.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    eventType: text("event_type").notNull(),
    stage: text("stage").notNull().default("acknowledged"),
    payloadJson: jsonb("payload_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("nebula_request_events_req_seq_uidx").on(table.requestId, table.seq),
    index("nebula_request_events_req_created_idx").on(table.requestId, table.createdAt),
  ]
);

export const nebulaContextGrants = pgTable(
  "nebula_context_grants",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('ngrt_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    ownerUserId: uuid("owner_user_id").notNull(),
    recipientUserId: uuid("recipient_user_id").notNull(),
    ownerShareEnabled: boolean("owner_share_enabled").notNull().default(true),
    recipientAssistantEnabled: boolean("recipient_assistant_enabled").notNull().default(true),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("nebula_context_grants_space_recipient_uidx").on(
      table.spaceId,
      table.recipientUserId
    ),
    index("nebula_context_grants_recipient_idx").on(table.recipientUserId),
  ]
);

export const nebulaDerivedContext = pgTable(
  "nebula_derived_context",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('nctx_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    sourceSpaceId: text("source_space_id").references(() => spaces.id, { onDelete: "set null" }),
    sourceRecordId: text("source_record_id"),
    ownershipKind: text("ownership_kind").notNull().default("user_preference"),
    summaryText: text("summary_text").notNull(),
    provenanceJson: jsonb("provenance_json").notNull().default({}),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("nebula_derived_context_user_active_idx").on(table.userId, table.invalidatedAt),
    index("nebula_derived_context_source_space_idx").on(table.sourceSpaceId, table.userId),
  ]
);

export const nebulaConfirmations = pgTable(
  "nebula_confirmations",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('ncfm_', replace(gen_random_uuid()::text, '-', ''))`),
    requestId: text("request_id")
      .notNull()
      .references(() => nebulaRequests.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").notNull(),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "set null" }),
    actionKind: text("action_kind").notNull(),
    targetRef: text("target_ref").notNull(),
    payloadHash: text("payload_hash").notNull(),
    permissionSnapshotHash: text("permission_snapshot_hash").notNull(),
    payloadJson: jsonb("payload_json").notNull().default({}),
    status: text("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("nebula_confirmations_actor_status_idx").on(table.actorUserId, table.status),
    index("nebula_confirmations_request_idx").on(table.requestId),
  ]
);

export const nebulaRoutines = pgTable(
  "nebula_routines",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('nrtn_', replace(gen_random_uuid()::text, '-', ''))`),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").notNull(),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    purpose: text("purpose").notNull(),
    scheduleExpr: text("schedule_expr").notNull().default("FREQ=DAILY;BYHOUR=9"),
    timezone: text("timezone").notNull().default("UTC"),
    enabled: boolean("enabled").notNull().default(false),
    notificationChannel: text("notification_channel").notNull().default("in_app"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("nebula_routines_actor_enabled_idx").on(table.actorUserId, table.enabled),
    index("nebula_routines_space_idx").on(table.spaceId),
  ]
);

export const nebulaRoutineRuns = pgTable(
  "nebula_routine_runs",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('nrrn_', replace(gen_random_uuid()::text, '-', ''))`),
    routineId: text("routine_id")
      .notNull()
      .references(() => nebulaRoutines.id, { onDelete: "cascade" }),
    requestId: text("request_id").references(() => nebulaRequests.id, { onDelete: "set null" }),
    scheduledForUtc: timestamp("scheduled_for_utc", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("queued"),
    outcomeJson: jsonb("outcome_json"),
    errorText: text("error_text"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("nebula_routine_runs_routine_occ_uidx").on(
      table.routineId,
      table.scheduledForUtc
    ),
    index("nebula_routine_runs_routine_created_idx").on(table.routineId, table.createdAt),
  ]
);

export const nebulaUsageLedger = pgTable(
  "nebula_usage_ledger",
  {
    id: text("id")
      .primaryKey()
      .default(sql`concat('nusg_', replace(gen_random_uuid()::text, '-', ''))`),
    requestId: text("request_id")
      .notNull()
      .references(() => nebulaRequests.id, { onDelete: "cascade" }),
    jobId: text("job_id").references(() => nebulaJobs.id, { onDelete: "set null" }),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").notNull(),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "set null" }),
    intent: text("intent").notNull(),
    provider: text("provider").notNull(),
    modelId: text("model_id").notNull(),
    pricingVersion: text("pricing_version").notNull().default("v1-2026-11"),
    pricingStatus: text("pricing_status").notNull().default("unknown"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costMicrocents: bigint("cost_microcents", { mode: "number" }).notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    outcome: text("outcome").notNull().default("succeeded"),
    computeCpuMs: integer("compute_cpu_ms").notNull().default(0),
    computeMemMbSec: integer("compute_mem_mb_sec").notNull().default(0),
    gpuMs: integer("gpu_ms").notNull().default(0),
    artifactUri: text("artifact_uri"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("nebula_usage_ledger_request_idx").on(table.requestId),
    index("nebula_usage_ledger_intent_created_idx").on(table.intent, table.createdAt),
    index("nebula_usage_ledger_actor_created_idx").on(table.actorUserId, table.createdAt),
  ]
);

// ============================================================================
// 32. V5.1 Unified Petri Kernel + Asset Catalog + Paid Entitlements
// ============================================================================
export const spaceBlocks = pgTable(
  "space_blocks",
  {
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    blockId: text("block_id").notNull(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    cardId: text("card_id"),
    type: text("type").notNull(),
    propsJson: jsonb("props_json").notNull().default({}),
    dataRefJson: jsonb("data_ref_json"),
    version: integer("version").notNull().default(1),
    tombstone: boolean("tombstone").notNull().default(false),
    provenanceJson: jsonb("provenance_json").notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.blockId] }),
    index("space_blocks_space_tombstone_updated_idx").on(
      table.spaceId,
      table.tombstone,
      table.updatedAt
    ),
    check("space_blocks_version_check", sql`${table.version} >= 1`),
  ]
);

export const petriTransitions = pgTable(
  "petri_transitions",
  {
    transitionId: text("transition_id")
      .primaryKey()
      .default(sql`concat('ptr_', replace(gen_random_uuid()::text, '-', ''))`),
    runId: text("run_id")
      .notNull()
      .references(() => nebulaRequests.id, { onDelete: "cascade" }),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    branchId: text("branch_id").notNull(),
    joinKey: text("join_key"),
    lane: text("lane").notNull().default("interactive"),
    name: text("name").notNull(),
    status: text("status").notNull().default("pending"),
    leaseOwner: text("lease_owner"),
    leaseGeneration: integer("lease_generation").notNull().default(0),
    inputTokenJson: jsonb("input_token_json").notNull().default({}),
    outputTokenJson: jsonb("output_token_json"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("petri_transitions_claim_idx")
      .on(table.lane, table.status, table.createdAt)
      .where(sql`${table.status} = 'pending'`),
    index("petri_transitions_sweep_idx")
      .on(table.status, table.expiresAt)
      .where(sql`${table.status} IN ('pending', 'claimed')`),
    index("petri_transitions_run_join_idx").on(table.runId, table.joinKey, table.status),
    uniqueIndex("petri_transitions_join_commit_uidx")
      .on(table.runId, table.joinKey, table.name)
      .where(sql`${table.name} = 'join_commit' AND ${table.joinKey} IS NOT NULL`),
    check(
      "petri_transitions_lane_check",
      sql`${table.lane} IN ('interactive', 'build', 'compute_paid', 'ontology_paid')`
    ),
    check(
      "petri_transitions_status_check",
      sql`${table.status} IN ('pending', 'claimed', 'done', 'failed', 'timeout', 'cancelled')`
    ),
    check(
      "petri_transitions_input_token_bytes_check",
      sql`octet_length(${table.inputTokenJson}::text) <= 16384`
    ),
    check(
      "petri_transitions_output_token_bytes_check",
      sql`${table.outputTokenJson} IS NULL OR octet_length(${table.outputTokenJson}::text) <= 16384`
    ),
  ]
);

export const spaceEventLog = pgTable(
  "space_event_log",
  {
    eventSeq: bigserial("event_seq", { mode: "number" }).primaryKey(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    runId: text("run_id").references(() => nebulaRequests.id, { onDelete: "set null" }),
    actorUserId: uuid("actor_user_id"),
    targetBlockId: text("target_block_id"),
    eventType: text("event_type").notNull(),
    payloadJson: jsonb("payload_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("space_event_log_space_seq_idx").on(table.spaceId, table.eventSeq)]
);

export const assetCatalog = pgTable(
  "asset_catalog",
  {
    assetId: uuid("asset_id").primaryKey().defaultRandom(),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    spaceId: text("space_id").references(() => spaces.id, { onDelete: "cascade" }),
    canonicalName: text("canonical_name").notNull(),
    competingGroupKey: text("competing_group_key"),
    definitionJson: jsonb("definition_json").notNull().default({}),
    definitionHash: text("definition_hash").notNull(),
    providerSource: text("provider_source").notNull().default("catalog"),
    certificationStatus: text("certification_status").notNull().default("validated"),
    synonymsJson: jsonb("synonyms_json").notNull().default([]),
    profileJson: jsonb("profile_json"),
    rebacScopeJson: jsonb("rebac_scope_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("asset_catalog_tenant_space_name_idx").on(
      table.tenantId,
      table.spaceId,
      table.canonicalName
    ),
    index("asset_catalog_tenant_competing_group_idx").on(
      table.tenantId,
      table.competingGroupKey
    ),
    check(
      "asset_catalog_provider_source_check",
      sql`${table.providerSource} IN ('catalog', 'nvidia_auto_ontology')`
    ),
    check("asset_catalog_certification_status_check", sql`${table.certificationStatus} IN ('draft', 'validated', 'certified')`),
  ]
);

export const ontologyLinks = pgTable("ontology_links", {
  linkId: text("link_id").primaryKey(), tenantId: text("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  fromSpaceId: text("from_space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }), fromEntityId: text("from_entity_id").notNull(), fromFieldId: text("from_field_id").notNull(),
  toSpaceId: text("to_space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }), toEntityId: text("to_entity_id").notNull(), toFieldId: text("to_field_id").notNull(),
  relationName: text("relation_name").notNull(), confidence: numeric("confidence").notNull(), certificationStatus: text("certification_status").notNull().default("validated"), createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("ontology_links_tenant_from_idx").on(table.tenantId, table.fromSpaceId, table.fromEntityId), index("ontology_links_tenant_to_idx").on(table.tenantId, table.toSpaceId, table.toEntityId), check("ontology_links_status_check", sql`${table.certificationStatus} IN ('draft','validated','certified')`)]);

export const ontologyActions = pgTable("ontology_actions", {
  actionId: text("action_id").primaryKey(), tenantId: text("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" }), spaceId: text("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  targetConcept: text("target_concept").notNull(), actionKey: text("action_key").notNull(), specActionId: text("spec_action_id").notNull(), requiresConfirmation: boolean("requires_confirmation").notNull().default(false), createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("ontology_actions_tenant_space_idx").on(table.tenantId, table.spaceId, table.targetConcept)]);

export const schemaMigrations = pgTable("schema_migrations", {
  version: text("version").primaryKey(), filename: text("filename").notNull(), sha256: text("sha256").notNull(), appliedAt: timestamp("applied_at", { withTimezone: true }).defaultNow().notNull(),
});

export const boardLineage = pgTable(
  "board_lineage",
  {
    lineageId: uuid("lineage_id").primaryKey().defaultRandom(),
    spaceId: text("space_id")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    blockId: text("block_id").notNull(),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assetCatalog.assetId, { onDelete: "cascade" }),
    transformRef: text("transform_ref"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("board_lineage_space_block_asset_uidx").on(
      table.spaceId,
      table.blockId,
      table.assetId
    ),
  ]
);

export const tenantEntitlements = pgTable(
  "tenant_entitlements",
  {
    tenantId: text("tenant_id")
      .primaryKey()
      .references(() => tenants.id, { onDelete: "cascade" }),
    planTier: text("plan_tier").notNull().default("free"),
    featuresJson: jsonb("features_json")
      .notNull()
      .default({ core_spaces: true, serverless_notebooks: false, nvidia_auto_ontology: false }),
    monthlyComputeBudgetMicrocents: bigint("monthly_compute_budget_microcents", { mode: "number" })
      .notNull()
      .default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "tenant_entitlements_plan_tier_check",
      sql`${table.planTier} IN ('free', 'pro', 'enterprise')`
    ),
  ]
);


