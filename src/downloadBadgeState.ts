export type DownloadBadgeLight = 'off' | 'active' | 'success' | 'warning';

export type DownloadBadgeEntryLike = {
  id: number;
  status: string;
};

export type DownloadBadgeState = {
  activeIds: number[];
  acknowledgedActiveIds: number[];
  unreadSuccessIds: number[];
  unreadWarningIds: number[];
};

const ACTIVE_STATUSES = new Set(['downloading', 'paused']);
const WARNING_STATUSES = new Set(['failed', 'cancelled', 'interrupted']);

function addUnique(ids: readonly number[], id: number): number[] {
  return ids.includes(id) ? [...ids] : [...ids, id];
}

function removeId(ids: readonly number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids];
}

export function createDownloadBadgeState(): DownloadBadgeState {
  return {
    activeIds: [],
    acknowledgedActiveIds: [],
    unreadSuccessIds: [],
    unreadWarningIds: [],
  };
}

export function applyDownloadEvent(
  state: DownloadBadgeState,
  event: DownloadBadgeEntryLike & { started?: boolean },
): DownloadBadgeState {
  const { id, status, started } = event;
  if (ACTIVE_STATUSES.has(status)) {
    const acknowledgedActiveIds = started === true
      ? removeId(state.acknowledgedActiveIds, id)
      : [...state.acknowledgedActiveIds];
    return {
      activeIds: addUnique(state.activeIds, id),
      acknowledgedActiveIds,
      unreadSuccessIds: removeId(state.unreadSuccessIds, id),
      unreadWarningIds: removeId(state.unreadWarningIds, id),
    };
  }
  if (status === 'completed') {
    return {
      activeIds: removeId(state.activeIds, id),
      acknowledgedActiveIds: removeId(state.acknowledgedActiveIds, id),
      unreadSuccessIds: addUnique(state.unreadSuccessIds, id),
      unreadWarningIds: removeId(state.unreadWarningIds, id),
    };
  }
  if (WARNING_STATUSES.has(status)) {
    return {
      activeIds: removeId(state.activeIds, id),
      acknowledgedActiveIds: removeId(state.acknowledgedActiveIds, id),
      unreadSuccessIds: removeId(state.unreadSuccessIds, id),
      unreadWarningIds: addUnique(state.unreadWarningIds, id),
    };
  }
  return {
    activeIds: removeId(state.activeIds, id),
    acknowledgedActiveIds: removeId(state.acknowledgedActiveIds, id),
    unreadSuccessIds: [...state.unreadSuccessIds],
    unreadWarningIds: [...state.unreadWarningIds],
  };
}

export function syncDownloadsSnapshot(
  state: DownloadBadgeState,
  entries: readonly DownloadBadgeEntryLike[],
): DownloadBadgeState {
  if (entries.length === 0) {
    return createDownloadBadgeState();
  }
  const statusById = new Map<number, string>();
  for (const entry of entries) {
    statusById.set(entry.id, entry.status);
  }
  const nextActiveIds = state.activeIds.filter((id) => {
    const snapshotStatus = statusById.get(id);
    return snapshotStatus === undefined || ACTIVE_STATUSES.has(snapshotStatus);
  });
  for (const entry of entries) {
    if (ACTIVE_STATUSES.has(entry.status) && !nextActiveIds.includes(entry.id)) {
      nextActiveIds.push(entry.id);
    }
  }
  const nextActiveSet = new Set(nextActiveIds);
  const nextAcknowledgedActiveIds = state.acknowledgedActiveIds.filter((id) => nextActiveSet.has(id));
  return {
    activeIds: nextActiveIds,
    acknowledgedActiveIds: nextAcknowledgedActiveIds,
    unreadSuccessIds: [...state.unreadSuccessIds],
    unreadWarningIds: [...state.unreadWarningIds],
  };
}

export function acknowledgeDownloadBadge(state: DownloadBadgeState): DownloadBadgeState {
  return {
    activeIds: [...state.activeIds],
    acknowledgedActiveIds: [...state.activeIds],
    unreadSuccessIds: [],
    unreadWarningIds: [],
  };
}

export function unreadDownloadBadgeCount(state: DownloadBadgeState): number {
  const acked = new Set(state.acknowledgedActiveIds);
  const unackedActive = state.activeIds.filter((id) => !acked.has(id)).length;
  return unackedActive + state.unreadSuccessIds.length + state.unreadWarningIds.length;
}

export function deriveDownloadBadgeLight(state: DownloadBadgeState): DownloadBadgeLight {
  const acked = new Set(state.acknowledgedActiveIds);
  const hasUnacknowledgedActive = state.activeIds.some((id) => !acked.has(id));
  const hasUnreadOutcome = state.unreadSuccessIds.length > 0 || state.unreadWarningIds.length > 0;
  if (state.activeIds.length > 0 && (hasUnacknowledgedActive || hasUnreadOutcome)) {
    return 'active';
  }
  if (state.unreadSuccessIds.length > 0) {
    return 'success';
  }
  if (state.unreadWarningIds.length > 0) {
    return 'warning';
  }
  return 'off';
}
