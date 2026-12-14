/**
 * Generate a UUID using the Web Crypto API
 */
function generateUUID(): string {
  return crypto.randomUUID();
}

export type SyncQueueItemType = 'routine_save' | 'session_end' | 'profile_update' | 'goals_update';
export type SyncQueuePriority = 'high' | 'normal';

export interface SyncQueueItem {
  id: string;                    // UUID for deduplication
  type: SyncQueueItemType;
  priority: SyncQueuePriority;   // high = sessions, normal = routines/profile
  payload: unknown;              // Operation-specific data
  createdAt: number;             // Timestamp
  attemptCount: number;
  lastAttemptAt?: number;
  nextRetryAt?: number;          // When to retry (exponential backoff)
  error?: string;                // Last error message
}

interface SyncQueueState {
  version: number;
  items: SyncQueueItem[];
  lastPersistAt: number;
}

export class SyncQueue {
  private items: Map<string, SyncQueueItem> = new Map();
  private readonly VERSION = 1;
  private owner: string | null = null;
  private generation = 0;

  constructor(userId: string | null) {
    this.setUser(userId);
  }

  get userId() { return this.owner; }
  get scope() { return this.generation; }

  setUser(userId: string | null) {
    if (this.owner === userId) return;
    this.generation++;
    this.owner = userId;
    this.items.clear();
    if (userId) this.loadFromStorage();
  }

  private get storageKey() {
    if (!this.owner) throw new Error('Sync queue requires an active account');
    return 'kinetic:sync-queue:v1:' + this.owner;
  }

  // The legacy key can contain work from several accounts. Claim only rows
  // verified against the authenticated account, and write the new copy first.
  async recoverLegacy(verify: (items: SyncQueueItem[]) => Promise<Set<string>>) {
    if (!this.owner) return;
    const scope = this.scope;
    const key = 'kinetic:sync-queue:v1';
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const legacy: SyncQueueState = JSON.parse(raw);
    if (legacy.version !== 1 || !Array.isArray(legacy.items)) return;
    const verified = await verify(legacy.items.filter(item => this.isValidQueueItem(item)));
    if (scope !== this.scope || !verified.size || localStorage.getItem(key) !== raw) return;
    const next = new Map(this.items);
    for (const item of legacy.items) {
      if (verified.has(item?.id) && !next.has(item.id)) next.set(item.id, item);
    }
    this.commit(next);
    const items = legacy.items.filter(item => !verified.has(item?.id));
    if (items.length) localStorage.setItem(key, JSON.stringify({ ...legacy, items }));
    else localStorage.removeItem(key);
  }

  /**
   * Add an item to the queue
   */
  add(item: Omit<SyncQueueItem, 'id'>): SyncQueueItem {
    const queueItem = { ...item, id: generateUUID() };
    this.commit(new Map(this.items).set(queueItem.id, queueItem));
    return queueItem;
  }

  /**
   * Get all items in the queue
   */
  getAll(): SyncQueueItem[] {
    return Array.from(this.items.values());
  }

  /**
   * Get items sorted by priority (high first) then by createdAt
   */
  getAllSorted(): SyncQueueItem[] {
    return this.getAll().sort((a, b) => {
      // High priority first
      if (a.priority !== b.priority) {
        return a.priority === 'high' ? -1 : 1;
      }
      // Then by creation time (oldest first)
      return a.createdAt - b.createdAt;
    });
  }

  /**
   * Get a specific item by ID
   */
  getById(id: string): SyncQueueItem | undefined {
    return this.items.get(id);
  }

  /**
   * Update an item in the queue
   */
  update(id: string, updates: Partial<SyncQueueItem>): SyncQueueItem | undefined {
    const item = this.items.get(id);
    if (!item) return undefined;

    const updated: SyncQueueItem = { ...item, ...updates };
    this.commit(new Map(this.items).set(id, updated));
    return updated;
  }

  /**
   * Remove an item from the queue
   */
  remove(id: string): boolean {
    const next = new Map(this.items);
    if (!next.delete(id)) return false;
    this.commit(next);
    return true;
  }

  clear(): void {
    this.commit(new Map());
  }

  /**
   * Get count of pending items
   */
  getCount(): number {
    return this.items.size;
  }

  /**
   * Get count by type
   */
  getCountByType(type: SyncQueueItemType): number {
    let count = 0;
    this.items.forEach(item => {
      if (item.type === type) count++;
    });
    return count;
  }

  // Never acknowledge an operation (or evict another one) on a failed write.
  private commit(items: Map<string, SyncQueueItem>): void {
    const state: SyncQueueState = {
      version: this.VERSION,
      items: Array.from(items.values()),
      lastPersistAt: Date.now(),
    };
    localStorage.setItem(this.storageKey, JSON.stringify(state));
    this.items = items;
  }

  /**
   * Load queue from localStorage
   */
  private loadFromStorage(): void {
    try {
      const stored = localStorage.getItem(this.storageKey);
      if (!stored) return;

      const state: SyncQueueState = JSON.parse(stored);

      // Validate version
      if (state.version !== this.VERSION) {
        console.warn('Sync queue version mismatch');
        return;
      }

      // Validate items
      if (!Array.isArray(state.items)) {
        console.warn('Invalid sync queue format');
        return;
      }

      // Restore items
      state.items.forEach(item => {
        if (this.isValidQueueItem(item)) {
          this.items.set(item.id, item);
        }
      });
    } catch (error) {
      console.error('Error loading sync queue:', error);
    }
  }

  /**
   * Validate queue item structure
   */
  private isValidQueueItem(item: unknown): item is SyncQueueItem {
    if (typeof item !== 'object' || item === null) return false;

    const obj = item as Record<string, unknown>;

    return (
      typeof obj.id === 'string' &&
      typeof obj.type === 'string' &&
      typeof obj.priority === 'string' &&
      typeof obj.createdAt === 'number' &&
      typeof obj.attemptCount === 'number'
    );
  }
}

// Singleton instance
export const syncQueue = new SyncQueue(null);
