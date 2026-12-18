// council 计票与权重（P3d，主规范 §6.4 council-v1 公式）：
//   qhat = (n*q + k*0.5)/(n+k), k=3；r = qhat / mean(participants qhat)；w = clamp(r^0.7, 0.5, 2.0)；
//   cold start（全部 n=0 或 qhat 全相同）→ 全部 w=1；n=0 的成员自身也取 w=1。
//   open 投票：按理由聚类（规范化后的理由文本相同视为同类；每簇权重=成员权重最大值），每个选项得分=其各簇权重之和，最高者胜；
//   binary（盲投）：不聚类，每票按角色权重计入所属选项；平票 → winner=null、tie=true、escalatedToHumanGate=true。
// 纯函数、确定性、无模型、无网络、无随机。

export const COUNCIL_WEIGHT_FORMULA_VERSION = "council-v1";
export const COUNCIL_WEIGHT_CONSTANTS = Object.freeze({ k: 3, prior: 0.5, gamma: 0.7, min: 0.5, max: 2.0 });

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v) => Math.round(v * 1e12) / 1e12;

function fail(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * 计算参与角色的香农收缩权重（council-v1）。
 * @param {Array<{roleId:string,q?:number,n:number}>} participants
 * @param {{k?:number,gamma?:number,min?:number,max?:number,prior?:number,sliceId?:string,taskClass?:string,modality?:string}} [options]
 */
export function computeCouncilWeights(participants, options = {}) {
  if (!Array.isArray(participants) || participants.length === 0) return fail("COUNCIL_NO_PARTICIPANTS", "computeCouncilWeights 需要至少一个参与角色");
  const k = finite(options.k) && options.k > 0 ? options.k : COUNCIL_WEIGHT_CONSTANTS.k;
  const prior = finite(options.prior) ? options.prior : COUNCIL_WEIGHT_CONSTANTS.prior;
  const gamma = finite(options.gamma) && options.gamma > 0 ? options.gamma : COUNCIL_WEIGHT_CONSTANTS.gamma;
  const min = finite(options.min) && options.min > 0 ? options.min : COUNCIL_WEIGHT_CONSTANTS.min;
  const max = finite(options.max) && options.max >= min ? options.max : COUNCIL_WEIGHT_CONSTANTS.max;
  const seen = new Set();
  const rows = [];
  for (let i = 0; i < participants.length; i += 1) {
    const p = participants[i];
    if (!isPlainObject(p) || typeof p.roleId !== "string" || p.roleId.trim() === "") return fail("COUNCIL_INVALID_PARTICIPANT", `participants[${i}] 缺少 roleId`);
    if (seen.has(p.roleId)) return fail("COUNCIL_INVALID_PARTICIPANT", `participants 中 roleId 重复：${p.roleId}`);
    seen.add(p.roleId);
    if (!Number.isInteger(p.n) || p.n < 0) return fail("COUNCIL_INVALID_PARTICIPANT", `participants[${i}] (${p.roleId}) 的 n 必须是 ≥0 的整数`);
    if (p.n > 0 && !(finite(p.q) && p.q >= 0 && p.q <= 1)) return fail("COUNCIL_INVALID_PARTICIPANT", `participants[${i}] (${p.roleId}) 的 q 必须是 0..1 的有限数字`);
    if (p.q !== undefined && !(finite(p.q) && p.q >= 0 && p.q <= 1)) return fail("COUNCIL_INVALID_PARTICIPANT", `participants[${i}] (${p.roleId}) 的 q 必须是 0..1 的有限数字`);
    const qhat = p.n === 0 ? prior : (p.n * p.q + k * prior) / (p.n + k);
    rows.push({ roleId: p.roleId, q: p.q ?? null, n: p.n, qhat });
  }
  const allZero = rows.every((r) => r.n === 0);
  const maxQ = Math.max(...rows.map((r) => r.qhat));
  const minQ = Math.min(...rows.map((r) => r.qhat));
  const identical = maxQ - minQ < 1e-12;
  let coldStart = false;
  let weights;
  let qbar = null;
  if (allZero || identical) {
    coldStart = true;
    weights = rows.map(() => 1);
    if (!allZero) qbar = rows.reduce((s, r) => s + r.qhat, 0) / rows.length;
  } else {
    const positive = rows.map((r) => r.qhat).filter((v) => v > 0);
    qbar = positive.reduce((s, v) => s + v, 0) / positive.length;
    weights = rows.map((r) => (r.n === 0 ? 1 : clamp(Math.pow(r.qhat / qbar, gamma), min, max)));
  }
  const audit = rows.map((r, i) => ({ roleId: r.roleId, q: r.q, n: r.n, qhat: round(r.qhat), weight: round(weights[i]) }));
  const weightMap = {};
  rows.forEach((r, i) => { weightMap[r.roleId] = round(weights[i]); });
  return {
    ok: true,
    formulaVersion: COUNCIL_WEIGHT_FORMULA_VERSION,
    weights: weightMap,
    audit,
    coldStart,
    qbar: qbar === null ? null : round(qbar),
    constants: { k, prior, gamma, min, max },
    sliceId: options.sliceId ?? null,
    taskClass: options.taskClass ?? null,
    modality: options.modality ?? null
  };
}

/** 规范化理由文本：NFKC、小写、去空白与标点/符号（用于 open 投票的簇键）。 */
export function normalizeCouncilReason(reason) {
  let s = String(reason ?? "");
  try { s = s.normalize("NFKC"); } catch { /* keep raw */ }
  return s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

/**
 * 计票。
 * @param {{mode?:"open"|"binary", votes:Array<{roleId:string,option:string,reason?:string,reasonCluster?:string,weight?:number}>, weights?:Record<string,number>, options?:string[], weightInfo?:object, formulaVersion?:string}} input
 */
export function tallyCouncilVotes(input = {}) {
  const mode = input.mode ?? "open";
  if (mode !== "open" && mode !== "binary") return fail("COUNCIL_INVALID_MODE", "mode 只能是 open 或 binary");
  const votes = input.votes;
  if (!Array.isArray(votes) || votes.length === 0) return fail("COUNCIL_NO_VOTES", "tallyCouncilVotes 需要至少一张票");
  const weights = isPlainObject(input.weights) ? input.weights : {};
  const weightInfo = isPlainObject(input.weightInfo) ? input.weightInfo : null;
  const formulaVersion = input.formulaVersion ?? weightInfo?.formulaVersion ?? COUNCIL_WEIGHT_FORMULA_VERSION;
  const seenRoles = new Set();
  const normalizedVotes = [];
  for (let i = 0; i < votes.length; i += 1) {
    const v = votes[i];
    if (!isPlainObject(v) || typeof v.roleId !== "string" || v.roleId.trim() === "") return fail("COUNCIL_INVALID_VOTE", `votes[${i}] 缺少 roleId`);
    if (seenRoles.has(v.roleId)) return fail("COUNCIL_DUPLICATE_VOTE", `同一角色只能投一票：${v.roleId}`);
    seenRoles.add(v.roleId);
    if (typeof v.option !== "string" || v.option.trim() === "") return fail("COUNCIL_INVALID_VOTE", `votes[${i}] 缺少 option`);
    const w = weights[v.roleId] ?? (finite(v.weight) ? v.weight : 1);
    if (!finite(w) || w < 0) return fail("COUNCIL_INVALID_WEIGHT", `角色 ${v.roleId} 的权重必须是非负有限数字`);
    if (v.reason !== undefined && typeof v.reason !== "string") return fail("COUNCIL_INVALID_VOTE", `votes[${i}].reason 必须是字符串`);
    if (v.reasonCluster !== undefined && typeof v.reasonCluster !== "string") return fail("COUNCIL_INVALID_VOTE", `votes[${i}].reasonCluster 必须是字符串`);
    normalizedVotes.push({ roleId: v.roleId, option: v.option, reason: v.reason ?? "", ...(v.reasonCluster !== undefined ? { reasonCluster: v.reasonCluster } : {}), weight: w });
  }
  const optionList = Array.isArray(input.options) && input.options.length > 0 ? [...new Set(input.options)] : [...new Set(normalizedVotes.map((v) => v.option))];
  if (optionList.length === 0) return fail("COUNCIL_INVALID_OPTIONS", "options 不能为空");
  for (const v of normalizedVotes) {
    if (!optionList.includes(v.option)) return fail("COUNCIL_INVALID_VOTE", `投票选项 ${v.option} 不在 options 内`);
  }
  if (mode === "binary" && optionList.length !== 2) return fail("COUNCIL_BINARY_REQUIRES_TWO_OPTIONS", "binary 模式必须恰好有两个选项");

  const buckets = new Map(optionList.map((o) => [o, { option: o, score: 0, clusters: [], votes: [] }]));
  const allClusters = [];
  if (mode === "binary") {
    for (const v of normalizedVotes) {
      const b = buckets.get(v.option);
      b.score += v.weight;
      b.votes.push({ roleId: v.roleId, option: v.option, weight: v.weight });
    }
  } else {
    // open：先按选项、再按理由簇聚合；相似理由（规范化后相同或显式 reasonCluster 相同）= 同一簇，簇权重=成员权重最大值
    for (const v of normalizedVotes) {
      const b = buckets.get(v.option);
      b.votes.push({ roleId: v.roleId, option: v.option, reason: v.reason, weight: v.weight });
      const explicit = typeof v.reasonCluster === "string" && v.reasonCluster.trim() !== "" ? `c:${v.reasonCluster.trim()}` : null;
      const norm = normalizeCouncilReason(v.reason);
      const key = explicit ?? (norm !== "" ? `r:${norm}` : `e:${v.roleId}`);
      let cluster = b.clusters.find((c) => c.key === key);
      if (!cluster) {
        cluster = { key, reason: v.reason || "（未给理由）", option: v.option, members: [], weight: 0, votes: 0 };
        b.clusters.push(cluster);
      }
      cluster.members.push(v.roleId);
      cluster.votes += 1;
      cluster.weight = Math.max(cluster.weight, v.weight);
    }
    for (const b of buckets.values()) {
      b.score = b.clusters.reduce((s, c) => s + c.weight, 0);
      for (const c of b.clusters) allClusters.push({ ...c, memberCount: c.members.length, weight: round(c.weight) });
    }
  }
  const scored = [...buckets.values()].map((b) => ({
    option: b.option,
    score: round(b.score),
    ...(mode === "open" ? { clusters: b.clusters.map((c) => ({ ...c, weight: round(c.weight) })) } : {}),
    votes: b.votes.map((v) => ({ ...v, weight: round(v.weight) }))
  }));
  const maxScore = Math.max(...scored.map((o) => o.score));
  const leaders = scored.filter((o) => Math.abs(o.score - maxScore) <= 1e-9).map((o) => o.option);
  const winner = leaders.length === 1 ? leaders[0] : null;
  const tie = leaders.length > 1;
  const sortedOptions = [...scored].sort((a, b) => b.score - a.score || (a.option < b.option ? -1 : a.option > b.option ? 1 : 0));
  return {
    ok: true,
    mode,
    formulaVersion,
    weightFormulaVersion: weightInfo?.formulaVersion ?? formulaVersion,
    weightsUsed: Object.fromEntries(normalizedVotes.map((v) => [v.roleId, round(v.weight)])),
    options: sortedOptions,
    winner,
    tie,
    tiedOptions: tie ? leaders : [],
    escalatedToHumanGate: tie,
    tieBreaker: tie ? "human_gate" : null,
    weightInfo,
    audit: {
      formulaVersion,
      voteCount: normalizedVotes.length,
      clusters: allClusters.map((c) => ({ key: c.key, option: c.option, reason: c.reason, members: c.members, weight: round(c.weight) })),
      votes: normalizedVotes.map((v) => ({ roleId: v.roleId, option: v.option, reason: v.reason ?? null, weight: round(v.weight) }))
    }
  };
}
