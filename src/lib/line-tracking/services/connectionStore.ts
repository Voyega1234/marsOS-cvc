import { prisma } from "@/lib/prisma";
import { parseJson, stringifyJson } from "@/lib/line-tracking/json";
import { isRealMode } from "@/lib/line-tracking/connectors";
import { CONNECTION_TYPES, type ConnectionType } from "@/lib/line-tracking/enums";
import {
  UNREADABLE_CONNECTION_MESSAGE,
  hasEncryptionKey,
  mergeConnectionPatch,
  needsSealing,
  openConnectionConfig,
  readConnectionConfig,
  sealConnectionConfig,
} from "./connectionSecrets";

/** Read a connector's RAW project config (for the edit form). */
export async function getConnectionConfig<T = Record<string, unknown>>(
  projectId: string,
  type: ConnectionType
): Promise<T> {
  const conn = await prisma.projectConnection.findUnique({
    where: { projectId_type: { projectId, type } },
  });
  return parseJson<T>(openConnectionConfig(conn?.configJson, `${projectId}/${type}`), {} as T);
}

/** False when the stored row is encrypted and cannot be opened. */
export async function isConnectionReadable(projectId: string, type: ConnectionType): Promise<boolean> {
  const conn = await prisma.projectConnection.findUnique({
    where: { projectId_type: { projectId, type } },
    select: { configJson: true },
  });
  return readConnectionConfig(conn?.configJson, `${projectId}/${type}`).ok;
}

/** Credentials are isolated per project; there are no inherited shared secrets. */
export async function getEffectiveConfig<T = Record<string, unknown>>(
  projectId: string,
  type: ConnectionType
): Promise<T> {
  return getConnectionConfig<T>(projectId, type);
}

export async function isConnectorReal(
  projectId: string,
  type: ConnectionType
): Promise<boolean> {
  const config = await getEffectiveConfig(projectId, type);
  return isRealMode(type, config as Record<string, unknown>);
}

/**
 * Upsert connector config, merging with existing values. Recomputes status.
 * A stored row that cannot be opened is refused, unless `replaceUnreadable` says to start over.
 */
export async function saveConnectionConfig(
  projectId: string,
  type: ConnectionType,
  patch: Record<string, unknown>,
  { replaceUnreadable = false }: { replaceUnreadable?: boolean } = {}
) {
  const existing = await prisma.projectConnection.findUnique({
    where: { projectId_type: { projectId, type } },
    select: { configJson: true },
  });
  // Blank incoming secret fields should not wipe stored secrets.
  const label = `${projectId}/${type}`;
  let plan = mergeConnectionPatch(existing?.configJson, patch, label);
  if (!plan.ok && replaceUnreadable) plan = mergeConnectionPatch(null, patch, label);
  if (!plan.ok) throw new Error(UNREADABLE_CONNECTION_MESSAGE);
  const { merged } = plan;
  const configJson = sealConnectionConfig(stringifyJson(merged));
  const connected = isRealMode(type, merged);
  return prisma.projectConnection.upsert({
    where: { projectId_type: { projectId, type } },
    create: {
      projectId,
      type,
      configJson,
      status: connected ? "CONNECTED" : "NOT_CONNECTED",
    },
    update: {
      configJson,
      // never downgrade a passing CONNECTED to NOT_CONNECTED just by re-saving
      status: connected ? "CONNECTED" : undefined,
    },
  });
}

/**
 * Encrypt this project's credential rows that are still plain text. Each row is updated only
 * if it still holds the value that was read, so a save made in between is not overwritten.
 */
export async function encryptStoredConnections(
  projectId: string
): Promise<{ ok: true; count: number } | { ok: false }> {
  if (!hasEncryptionKey()) return { ok: false };
  const rows = await prisma.projectConnection.findMany({
    where: { projectId, type: { in: [...CONNECTION_TYPES] } },
    select: { id: true, configJson: true },
  });
  let count = 0;
  for (const row of rows) {
    if (!needsSealing(row.configJson)) continue;
    const result = await prisma.projectConnection.updateMany({
      where: { id: row.id, configJson: row.configJson },
      data: { configJson: sealConnectionConfig(row.configJson) },
    });
    count += result.count;
  }
  return { ok: true, count };
}

/** How many credential rows of this project are still plain text. */
export async function countPlainConnections(projectId: string): Promise<number> {
  const rows = await prisma.projectConnection.findMany({
    where: { projectId, type: { in: [...CONNECTION_TYPES] } },
    select: { configJson: true },
  });
  return rows.filter((row) => needsSealing(row.configJson)).length;
}
