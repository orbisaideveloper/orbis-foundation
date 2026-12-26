import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChatStorageManager,
  DEFAULT_CHAT_STORAGE_BUDGET_BYTES,
  STORAGE_WARNING_RATIO,
} from "../ChatStorageManager";

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ChatStorageManager privacy contract", () => {
  it("keeps consent partitioned by profile and defaults to 500 MB", () => {
    const storage = new ChatStorageManager();
    expect(DEFAULT_CHAT_STORAGE_BUDGET_BYTES).toBe(500 * 1024 * 1024);
    expect(STORAGE_WARNING_RATIO).toBe(0.8);
    expect(storage.getConsent("account-a")).toBeNull();
    storage.setConsent("account-a", "accepted");
    storage.setConsent("account-b", "declined");
    expect(storage.getConsent("account-a")).toBe("accepted");
    expect(storage.getConsent("account-b")).toBe("declined");
    expect(storage.getLearningConsent("account-a")).toBeNull();
    storage.setLearningConsent("account-a", "accepted");
    storage.setLearningConsent("account-b", "declined");
    expect(storage.getLearningConsent("account-a")).toBe("accepted");
    expect(storage.getLearningConsent("account-b")).toBe("declined");
  });

  it("creates one stable device-local anonymous profile", () => {
    vi.stubGlobal("crypto", { randomUUID: () => "anonymous-id" });
    const storage = new ChatStorageManager();
    expect(storage.getOrCreateAnonymousProfileId()).toBe(
      "anonymous-anonymous-id",
    );
    expect(storage.getOrCreateAnonymousProfileId()).toBe(
      "anonymous-anonymous-id",
    );
  });

  it("fails with a bounded error when IndexedDB initialization hangs", async () => {
    vi.stubGlobal("indexedDB", { open: vi.fn(() => ({})) });
    const storage = new ChatStorageManager();
    await expect(storage.init(5)).rejects.toThrow("STORAGE_INIT_TIMEOUT");
  });

  it.each([
    ["getPendingClarification", "clarifications", ["account-a", "chat-a"]],
    ["getCachedResponse", "responseCache", ["cache-key"]],
  ] as const)(
    "deletes expired records transactionally through %s",
    async (method, expectedStore, args) => {
      const deleted: string[] = [];
      const value = { expiresAt: Date.now() - 1 };
      const request: Record<string, unknown> = { result: value };
      const store = {
        get: vi.fn(() => {
          queueMicrotask(() => (request.onsuccess as () => void)());
          return request;
        }),
        delete: vi.fn((key: string) => deleted.push(key)),
      };
      const transaction: Record<string, any> = {
        objectStore: vi.fn(() => store),
      };
      const storage = new ChatStorageManager();
      (storage as any).db = {
        transaction: vi.fn((storeName: string, mode: string) => {
          expect(storeName).toBe(expectedStore);
          expect(mode).toBe("readwrite");
          setTimeout(() => transaction.oncomplete?.(), 0);
          return transaction;
        }),
      };

      await expect((storage[method] as any)(...args)).resolves.toBeNull();
      expect(deleted).toEqual([
        method === "getPendingClarification" ? "account-a:chat-a" : "cache-key",
      ]);
    },
  );
});

// An in-memory IndexedDB boundary fixture: the manager's own operations, not
// the fake, perform profile filtering, budgets, expiry, sorting and deletion.
function memoryStorage(budgetBytes?: number) {
  type Row = Record<string, unknown>;
  type Key = string | number;
  const tables = new Map<string, Map<Key, Row>>();
  for (const name of ["conversations", "messages", "personalMemory", "clarifications", "responseCache", "chatTestLogs"]) {
    tables.set(name, new Map());
  }
  function request<T>(result: T) {
    const event: { result: T; onsuccess?: () => void } = { result };
    queueMicrotask(() => event.onsuccess?.());
    return event;
  }
  function store(name: string) {
    const table = tables.get(name);
    if (!table) throw new Error("UNKNOWN_STORE:" + name);
    const keyOf = (row: Row) => (row.id ?? row.key) as Key;
    return {
      get: (key: Key) => request(table.get(key)),
      getAll: () => request([...table.values()]),
      put: (row: Row) => { table.set(keyOf(row), { ...row }); },
      delete: (key: Key) => { table.delete(key); },
      index: (field: string) => ({
        getAll: (value: unknown) => request([...table.values()].filter(row => row[field] === value)),
        getAllKeys: (value: unknown) => request([...table.values()].filter(row => row[field] === value).map(keyOf)),
      }),
    };
  }
  const db = {
    transaction: (names: string | string[], mode: string) => {
      const selected = Array.isArray(names) ? names : [names];
      const tx: { objectStore: (name: string) => ReturnType<typeof store>; oncomplete?: () => void } = {
        objectStore(name) {
          if (!selected.includes(name)) throw new Error("STORE_NOT_IN_TRANSACTION:" + name);
          return store(name);
        },
      };
      if (mode === "readwrite") setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
    close: vi.fn(),
  };
  const storage = new ChatStorageManager(budgetBytes);
  Object.assign(storage, { db });
  return { storage, tables, db };
}

describe("ChatStorageManager isolated records and failure boundaries", () => {
  it("does not claim device persistence or consent when local storage is unavailable", async () => {
    const throwUnavailable = () => { throw new Error("unavailable"); };
    vi.stubGlobal("localStorage", { getItem: throwUnavailable, setItem: throwUnavailable });
    vi.stubGlobal("crypto", { randomUUID: () => "ephemeral-id" });
    vi.stubGlobal("indexedDB", undefined);
    const storage = new ChatStorageManager();
    expect(storage.getConsent("a")).toBeNull();
    expect(storage.getLearningConsent("a")).toBeNull();
    expect(() => storage.setConsent("a", "accepted")).toThrow("CONSENT_STORAGE_UNAVAILABLE");
    expect(() => storage.setLearningConsent("a", "accepted")).toThrow("LEARNING_CONSENT_STORAGE_UNAVAILABLE");
    expect(() => storage.setConsent("a", "declined")).not.toThrow();
    expect(() => storage.setLearningConsent("a", "declined")).not.toThrow();
    expect(storage.getOrCreateAnonymousProfileId()).toBe("anonymous-session-ephemeral-id");
    await expect(storage.init()).rejects.toThrow("STORAGE_UNAVAILABLE");
    await expect(storage.getMessagesByConversation("c", "a")).rejects.toThrow("STORAGE_NOT_INITIALIZED");
  });

  it("keeps profile messages, cached responses, clarification and consent separate when clearing one profile", async () => {
    const { storage, tables, db } = memoryStorage();
    const now = Date.now();
    const conversation = await storage.createConversation("c-a", "a");
    expect(conversation).toMatchObject({ id: "c-a", profileId: "a", title: "New Chat" });
    await storage.createConversation("c-b", "b", "Other");
    await storage.saveMessage({ id: 12, profileId: "a", conversationId: "c-a", role: "assistant", content: "later", createdAt: now + 2 });
    await storage.saveMessage({ id: 11, profileId: "a", conversationId: "c-a", role: "user", content: "first", createdAt: now + 1 });
    await storage.saveMessage({ id: 21, profileId: "b", conversationId: "c-b", role: "user", content: "other", createdAt: now });
    expect((await storage.getMessagesByConversation("c-a", "a")).map(m => m.id)).toEqual([11, 12]);
    expect(await storage.getMessagesByConversation("c-a", "b")).toEqual([]);
    const pending = { kind: "weather-location" as const, originalRequest: "weather", createdAt: now, expiresAt: now + 60_000 };
    await storage.setPendingClarification("a", "c-a", pending);
    await storage.setPendingClarification("b", "c-b", pending);
    expect(await storage.getPendingClarification("a", "c-a")).toMatchObject(pending);
    const cache = { key: "a:weather", profileId: "a", normalizedQuery: "weather", createdAt: now, expiresAt: now + 60_000,
      freshnessClass: "weather" as const, response: { message: { role: "assistant" as const, content: "fixture" }, provider: { name: "test", type: "test" } } };
    await storage.saveCachedResponse(cache);
    await storage.saveCachedResponse({ ...cache, key: "b:weather", profileId: "b" });
    expect(await storage.getCachedResponse(cache.key)).toEqual(cache);
    expect(await storage.getCachedResponse("missing")).toBeNull();
    storage.setConsent("a", "accepted");
    storage.setLearningConsent("a", "accepted");
    storage.setConsent("b", "declined");
    storage.setLearningConsent("b", "declined");
    tables.get("personalMemory")!.set("m-a", { id: "m-a", profileId: "a", summary: "private a" });
    tables.get("personalMemory")!.set("m-b", { id: "m-b", profileId: "b", summary: "private b" });
    expect(await storage.getPersonalMemory("a")).toHaveLength(1);
    await storage.clearPersonalMemory("a");
    expect(await storage.getPersonalMemory("a")).toEqual([]);
    expect(await storage.getPersonalMemory("b")).toHaveLength(1);
    tables.get("personalMemory")!.set("m-a", { id: "m-a", profileId: "a", summary: "private a" });
    await storage.setPendingClarification("a", "c-a", null);
    expect(await storage.getPendingClarification("a", "c-a")).toBeNull();
    await storage.setPendingClarification("a", "c-a", pending);
    const usageBefore = await storage.getUsage("a");
    expect(usageBefore.logicalBytes).toBeGreaterThan(0);
    await storage.clearAllForProfile("a");
    expect(await storage.getMessagesByConversation("c-a", "a")).toEqual([]);
    expect(await storage.getCachedResponse("a:weather")).toBeNull();
    expect(await storage.getPendingClarification("a", "c-a")).toBeNull();
    expect(await storage.getPersonalMemory("a")).toEqual([]);
    expect(storage.getConsent("a")).toBeNull();
    expect(storage.getLearningConsent("a")).toBeNull();
    expect(await storage.getMessagesByConversation("c-b", "b")).toHaveLength(1);
    expect(await storage.getCachedResponse("b:weather")).toMatchObject({ profileId: "b" });
    expect(await storage.getPendingClarification("b", "c-b")).toMatchObject(pending);
    expect(await storage.getPersonalMemory("b")).toHaveLength(1);
    expect(storage.getConsent("b")).toBe("declined");
    expect(storage.getLearningConsent("b")).toBe("declined");
    expect((await storage.getUsage("a")).logicalBytes).toBeLessThan(usageBefore.logicalBytes);
    storage.close();
    expect(db.close).toHaveBeenCalledOnce();
  });

  it("enforces the byte budget before saving, without a partial conversation record", async () => {
    const { storage, tables } = memoryStorage(160);
    await expect(storage.createConversation("c", "a", "x".repeat(1_000))).rejects.toThrow("STORAGE_BUDGET_EXCEEDED");
    expect(tables.get("conversations")!.size).toBe(0);
  });
});

describe("ChatStorageManager database lifecycle and diagnostic retention", () => {
  it("creates required stores and indexes, closes on version change and can initialize again", async () => {
    const created = new Map<string, Set<string>>();
    const makeStore = (name: string) => {
      const indexes = new Set<string>();
      created.set(name, indexes);
      return {
        indexNames: { contains: (key: string) => indexes.has(key) },
        createIndex: (key: string) => { indexes.add(key); },
      };
    };
    const db: { objectStoreNames: { contains: (name: string) => boolean }; createObjectStore: typeof makeStore;
      close: ReturnType<typeof vi.fn>; onversionchange?: () => void } = {
      objectStoreNames: { contains: name => created.has(name) },
      createObjectStore: makeStore,
      close: vi.fn(),
    };
    const open = vi.fn(() => {
      const request: { result: typeof db; transaction: { objectStore: ReturnType<typeof vi.fn> }; onupgradeneeded?: () => void; onsuccess?: () => void } = {
        result: db, transaction: { objectStore: vi.fn((name: string) => ({
          indexNames: { contains: (key: string) => created.get(name)?.has(key) },
          createIndex: (key: string) => created.get(name)?.add(key),
        })) },
      };
      queueMicrotask(() => { request.onupgradeneeded?.(); request.onsuccess?.(); });
      return request;
    });
    vi.stubGlobal("indexedDB", { open });
    const storage = new ChatStorageManager();
    await storage.init();
    expect([...created.keys()].sort()).toEqual(["chatTestLogs", "clarifications", "conversations", "messages", "personalMemory", "responseCache"]);
    expect(created.get("messages")).toEqual(new Set(["profileId", "conversationId"]));
    expect(created.get("chatTestLogs")).toEqual(new Set(["profileId", "conversationId"]));
    await storage.init();
    expect(open).toHaveBeenCalledOnce();
    db.onversionchange?.();
    expect(db.close).toHaveBeenCalledOnce();
    created.get("messages")?.delete("profileId");
    created.get("conversations")?.delete("profileId");
    await storage.init();
    expect(open).toHaveBeenCalledTimes(2);
    expect(created.get("messages")?.has("profileId")).toBe(true);
    expect(created.get("conversations")?.has("profileId")).toBe(true);
    storage.close();
    expect(db.close).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["onerror", "STORAGE_INIT_FAILED"],
    ["onblocked", "STORAGE_UPGRADE_BLOCKED"],
  ] as const)("rejects on database %s before reporting initialization", async (event, error) => {
    const request: { onerror?: () => void; onblocked?: () => void } = {};
    vi.stubGlobal("indexedDB", { open: vi.fn(() => {
      queueMicrotask(() => request[event]?.());
      return request;
    }) });
    await expect(new ChatStorageManager().init()).rejects.toThrow(error);
  });

  it("joins test logs to same-profile messages, sorts by completion and deletes only selected logs", async () => {
    const { storage } = memoryStorage();
    const now = Date.now();
    await storage.createConversation("ca", "a");
    await storage.createConversation("cb", "b");
    await storage.saveMessage({ id: 1, profileId: "a", conversationId: "ca", role: "user", content: "private A", createdAt: now });
    await storage.saveMessage({ id: 2, profileId: "a", conversationId: "ca", role: "assistant", content: "answer A", createdAt: now + 1 });
    await storage.saveMessage({ id: 3, profileId: "b", conversationId: "cb", role: "user", content: "private B", createdAt: now });
    const log = {
      id: "log-a", profileId: "a", conversationId: "ca", userMessageId: 1, assistantMessageId: 2,
      startedAt: now, completedAt: now + 1, durationMs: 1, providerName: "fixture", providerType: "fixture",
      route: null, routingDurationMs: null, delivery: "fresh" as const, outcome: "success" as const,
      clarificationState: null, errorCategory: null,
    };
    await storage.saveTestLog(log);
    await storage.saveTestLog({ ...log, id: "log-a2", completedAt: now + 2, assistantMessageId: 3 });
    await storage.saveTestLog({ ...log, id: "log-b", profileId: "b", conversationId: "cb", userMessageId: 3 });
    const entries = await storage.getTestLogEntries("a");
    expect(entries.map(entry => entry.id)).toEqual(["log-a2", "log-a"]);
    expect(entries[0].assistantMessage).toBeNull();
    expect(entries[1].assistantMessage?.content).toBe("answer A");
    await storage.clearTestLogs("a");
    expect(await storage.getTestLogEntries("a")).toEqual([]);
    expect(await storage.getTestLogEntries("b")).toHaveLength(1);
  });
});

describe("ChatStorageManager late events and request error normalization", () => {
  it("closes a late connection rather than silently accepting storage after timeout", async () => {
    const result = { close: vi.fn() };
    const request: { result: typeof result; onsuccess?: () => void } = { result };
    vi.stubGlobal("indexedDB", { open: vi.fn(() => request) });
    const storage = new ChatStorageManager();
    await expect(storage.init(1)).rejects.toThrow("STORAGE_INIT_TIMEOUT");
    request.onsuccess?.();
    expect(result.close).toHaveBeenCalledOnce();
    await expect(storage.getMessagesByConversation("c", "a")).rejects.toThrow("STORAGE_NOT_INITIALIZED");
  });

  it.each([
    [new Error("database access failed"), "database access failed"],
    ["request failed", "request failed"],
    ["", "STORAGE_REQUEST_FAILED"],
    [null, "STORAGE_REQUEST_FAILED"],
  ])("handles a failed IndexedDB request without fabricating records (%s)", async (reason, message) => {
    const request: { error: unknown; onerror?: () => void } = { error: reason };
    const db = { transaction: () => ({ objectStore: () => ({ index: () => ({
      getAll: () => { queueMicrotask(() => request.onerror?.()); return request; },
    }) }) }) };
    const storage = new ChatStorageManager();
    Object.assign(storage, { db });
    await expect(storage.getMessagesByConversation("c", "a")).rejects.toThrow(message);
  });
});
