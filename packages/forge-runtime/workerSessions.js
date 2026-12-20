// P7 · A3（v0.17.0）：Worker 会话跨 run 持久化 + 同 key FIFO 并发排队。
// - 同 key 代表同一个长期对话/记忆体：同一时刻只能有一个 acquire 在跑，其余按先来先服务排队；
// - 不同 key 互不阻塞；排队中的任务可通过 ctx.signal 取消（WORKER_QUEUE_ABORTED）；
// - 每个 key 的会话在占用结束后序列化并原子写入文件；新 manager（新进程）首次使用该 key 时恢复；
// - 序列化/恢复可用 serialize/restore 自定义；默认按 JSON 可序列化对象处理。
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const WORKER_SESSION_STORE_VERSION = 1;

/** <DSH_HOME 或 ~/.dsh>/storages/dsh-spinner/worker-sessions.json */
export function workerSessionsFile(env = process.env) {
  const home = env && typeof env.DSH_HOME === "string" && env.DSH_HOME.trim() ? env.DSH_HOME.trim() : path.join(os.homedir(), ".dsh");
  return path.join(home, "storages", "dsh-spinner", "worker-sessions.json");
}

function workerError(code, message, extra = {}) {
  const e = new Error(message);
  e.code = code;
  Object.assign(e, extra);
  return e;
}

function defaultCreate(key, node) {
  return { key, turns: [], meta: { nodeId: node?.id ?? null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } };
}

function defaultSerialize(session) {
  const json = JSON.stringify(session);
  if (json === undefined) throw new Error("worker session 不可 JSON 序列化，请提供 serialize(session)");
  return JSON.parse(json);
}

function defaultRestore(data, key) {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return { key, value: data };
  return { ...data, key };
}

/**
 * @param {object} options
 * @param {string|null} [options.file] 持久化文件；省略 = 仅内存（不写盘）
 * @param {(key:string,node:any,ctx:any)=>any} [options.create] 首次创建会话（默认 {key, turns:[], meta}）
 * @param {(data:any,key:string,node:any,ctx:any)=>any} [options.restore] 从持久化数据恢复（默认浅克隆 + key）
 * @param {(session:any,key:string)=>any} [options.serialize] 会话快照（默认 JSON 往返）
 * @param {()=>string} [options.clock] ISO 时间源（新会话 updatedAt 等）
 * @param {(error:Error, info:{phase:string,key?:string})=>void} [options.onError] 加载/恢复/序列化/写盘错误回调（不抛出）
 */
export function createWorkerSessionManager(options = {}) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) throw new TypeError("createWorkerSessionManager: options 必须是对象");
  const file = options.file === undefined ? null : options.file;
  if (file !== null && (typeof file !== "string" || !file.trim())) throw new TypeError("createWorkerSessionManager: file 必须是非空路径字符串或 null");
  const create = options.create === undefined ? defaultCreate : options.create;
  const restore = options.restore === undefined ? defaultRestore : options.restore;
  const serialize = options.serialize === undefined ? defaultSerialize : options.serialize;
  const clock = options.clock === undefined ? (() => new Date().toISOString()) : options.clock;
  const onError = typeof options.onError === "function" ? options.onError : null;
  if (typeof create !== "function") throw new TypeError("createWorkerSessionManager: create 必须是函数");
  if (typeof restore !== "function") throw new TypeError("createWorkerSessionManager: restore 必须是函数");
  if (typeof serialize !== "function") throw new TypeError("createWorkerSessionManager: serialize 必须是函数");
  if (typeof clock !== "function") throw new TypeError("createWorkerSessionManager: clock 必须是函数");

  const sessions = new Map();
  const queues = new Map(); // key -> { busy:boolean, waiting:Entry[] }
  let store = { version: WORKER_SESSION_STORE_VERSION, updatedAt: null, sessions: {} };
  let lastError = null;
  let closed = false;

  function report(error, info) {
    lastError = { error: error?.message ?? String(error), ...info, at: clock() };
    if (onError) {
      try { onError(error, info); } catch { /* 回调异常不外泄 */ }
    }
  }

  function load() {
    if (!file) return;
    try {
      if (!fs.existsSync(file)) return;
      const raw = fs.readFileSync(file, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || typeof parsed.sessions !== "object" || parsed.sessions === null) throw new Error("worker-sessions 文件结构不正确");
      store = { version: WORKER_SESSION_STORE_VERSION, updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null, sessions: parsed.sessions };
    } catch (e) {
      store = { version: WORKER_SESSION_STORE_VERSION, updatedAt: null, sessions: {} };
      report(e, { phase: "load" });
    }
  }

  function writeStore() {
    if (!file) return true;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
      fs.renameSync(tmp, file);
      return true;
    } catch (e) {
      report(e, { phase: "persist" });
      return false;
    }
  }

  function ensure(key, node, ctx) {
    if (sessions.has(key)) return sessions.get(key);
    const saved = store.sessions[key];
    let session;
    if (saved !== undefined) {
      try {
        session = restore(saved.data, key, node, ctx);
        if (session === undefined || session === null) throw new Error("restore 返回空会话");
      } catch (e) {
        report(e, { phase: "restore", key });
        session = create(key, node, ctx);
      }
    } else {
      session = create(key, node, ctx);
    }
    sessions.set(key, session);
    return session;
  }

  function persistKey(key) {
    if (!file || !sessions.has(key)) return;
    try {
      const data = serialize(sessions.get(key), key);
      const at = clock();
      store.sessions[key] = { data, updatedAt: at };
      store.updatedAt = at;
      writeStore();
    } catch (e) {
      report(e, { phase: "serialize", key });
    }
  }

  function flush() {
    if (!file) return { ok: true, file: null };
    const ok = writeStore();
    return { ok, file, error: ok ? null : lastError?.error ?? null };
  }

  function abortError() {
    return workerError("WORKER_QUEUE_ABORTED", "等待同 key Worker 会话排队时被取消");
  }

  function cleanupEntry(entry) {
    if (entry.onAbort && entry.signal) {
      try { entry.signal.removeEventListener("abort", entry.onAbort); } catch { /* ignore */ }
    }
  }

  function pump(key) {
    const q = queues.get(key);
    if (!q || q.busy) return;
    const entry = q.waiting.shift();
    if (!entry) {
      queues.delete(key);
      return;
    }
    cleanupEntry(entry);
    if (entry.signal?.aborted) {
      entry.reject(abortError());
      pump(key);
      return;
    }
    q.busy = true;
    (async () => {
      let result;
      let error = null;
      try {
        const session = ensure(key, entry.node, entry.ctx);
        result = await entry.fn(session, { key, queued: entry.queued });
      } catch (e) {
        error = e;
      }
      persistKey(key);
      q.busy = false;
      if (q.waiting.length === 0) queues.delete(key);
      else pump(key);
      if (error) entry.reject(error);
      else entry.resolve(result);
    })();
  }

  /**
   * 独占获取某 key 的会话并执行 fn(session, info)。
   * 同 key 串行（FIFO），不同 key 并行。fn 抛错时错误原样拒绝，但会话仍会被持久化。
   */
  function acquire(key, node, ctx, fn) {
    if (typeof key !== "string" || !key) return Promise.reject(new TypeError("acquire: key 必须是非空字符串"));
    if (typeof fn !== "function") return Promise.reject(new TypeError("acquire: fn 必须是函数"));
    if (closed) return Promise.reject(workerError("WORKER_POOL_CLOSED", "Worker 会话管理器已关闭"));
    const signal = ctx && typeof ctx === "object" ? ctx.signal : undefined;
    return new Promise((resolve, reject) => {
      const entry = { key, node, ctx, fn, resolve, reject, signal: signal && typeof signal.addEventListener === "function" ? signal : null, onAbort: null, queued: false };
      const q = queues.get(key);
      if (!q) queues.set(key, { busy: false, waiting: [entry] });
      else q.waiting.push(entry);
      const queue = queues.get(key);
      if (queue.busy) entry.queued = true;
      if (entry.signal) {
        entry.onAbort = () => {
          const idx = queue.waiting.indexOf(entry);
          if (idx >= 0) queue.waiting.splice(idx, 1);
          if (queue.waiting.length === 0 && !queue.busy) queues.delete(key);
          cleanupEntry(entry);
          reject(abortError());
        };
        if (entry.signal.aborted) {
          queue.waiting.pop();
          cleanupEntry(entry);
          reject(abortError());
          return;
        }
        entry.signal.addEventListener("abort", entry.onAbort, { once: true });
      }
      pump(key);
    });
  }

  load();

  return {
    file,
    get keyCount() { return new Set([...sessions.keys(), ...Object.keys(store.sessions)]).size; },
    get(key, node, ctx) {
      if (typeof key !== "string" || !key) throw new TypeError("get: key 必须是非空字符串");
      return ensure(key, node, ctx);
    },
    has(key) { return sessions.has(key) || Object.prototype.hasOwnProperty.call(store.sessions, key); },
    keys() { return [...new Set([...sessions.keys(), ...Object.keys(store.sessions)])]; },
    size() { return new Set([...sessions.keys(), ...Object.keys(store.sessions)]).size; },
    acquire,
    delete(key) {
      sessions.delete(key);
      delete store.sessions[key];
      if (file) { store.updatedAt = clock(); writeStore(); }
      return true;
    },
    clear() {
      sessions.clear();
      store.sessions = {};
      if (file) { store.updatedAt = clock(); writeStore(); }
    },
    isBusy(key) { return Boolean(queues.get(key)?.busy); },
    pending(key) { const q = queues.get(key); return q ? q.waiting.length : 0; },
    queuedKeys() { return [...queues.keys()]; },
    flush,
    reload() {
      if (file) { load(); sessions.clear(); }
    },
    close() {
      if (closed) return;
      closed = true;
      for (const q of queues.values()) {
        for (const entry of q.waiting) { cleanupEntry(entry); entry.reject(workerError("WORKER_POOL_CLOSED", "Worker 会话管理器已关闭")); }
        q.waiting.length = 0;
      }
      queues.clear();
      flush();
    },
    lastError: () => lastError,
    snapshot() {
      const queuesObj = {};
      for (const [k, q] of queues.entries()) queuesObj[k] = { running: q.busy, pending: q.waiting.length };
      return { file, sessions: this.keys(), queues: queuesObj, lastError };
    }
  };
}
