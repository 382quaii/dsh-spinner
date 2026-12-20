// dsh-spinner P1 authoring 层统一入口（供包 exports "./authoring" 与外部集成使用）。
export { canonicalJson, contractCore, contractHash, verifyContractHash, CONTRACT_HASH_ALGORITHM, CONTRACT_HASH_PREFIX } from "./contract.js";
export { compile, compileAll, estimateTokens, countNegativeInstructions, sanitizeIntent, splitSentences, AUTHORING_VERSION, MAX_NEGATIVE_INSTRUCTIONS, TOKEN_ESTIMATOR } from "./compiler.js";
export { projectForm, projectTextDag, toMermaid, irDigest } from "./projection.js";
export { validateTemplate, evaluateAssertion } from "./validate-template.js";
export { flattenIR, hasBlockNodes } from "./flatten.js";
export { BUILTIN_BLOCK_DEFINITIONS, builtinBlockIds, withBuiltinBlocks } from "./builtin-blocks.js";
export { validateDialectDescriptor, loadDialect, loadDialects, DIALECT_DIR, BUILTIN_DIALECT_IDS } from "./dialects/index.js";
export { sanitizeIntentText, scanText } from "./sanitize.js";
export { collectIntentTexts, scanDialectPollution, validateIntentShape } from "./lint.js";
export { defaultCustomDialectDir, loadCustomDialects, loadAllDialects, verifyDialectContract, explainDialectErrors } from "./dialect-loader.js";
