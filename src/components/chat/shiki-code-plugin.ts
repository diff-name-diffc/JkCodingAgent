import type { CodeHighlighterPlugin } from "streamdown";
import {
  isSupportedHighlightLanguage,
  SUPPORTED_HIGHLIGHT_LANGUAGES,
  CODE_THEME,
  tokenizeCode,
} from "../../utils/shiki";

type TokenResult = NonNullable<ReturnType<CodeHighlighterPlugin["highlight"]>>;
type HighlightCallback = (result: TokenResult) => void;
type SupportedLanguages = ReturnType<CodeHighlighterPlugin["getSupportedLanguages"]>;

const MAX_CACHED_CODE_LENGTH = 64 * 1024;
const TOKEN_CACHE_CAPACITY = 200;

// LRU：Map 插入序 + get 命中后重插到末尾，容量超限时淘汰最久未用项。
const tokenCache = new Map<string, TokenResult>();

function cacheGet(key: string): TokenResult | undefined {
  const hit = tokenCache.get(key);
  if (hit !== undefined) {
    tokenCache.delete(key);
    tokenCache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, value: TokenResult, codeLength: number): void {
  if (codeLength > MAX_CACHED_CODE_LENGTH) return;
  if (tokenCache.has(key)) tokenCache.delete(key);
  tokenCache.set(key, value);
  while (tokenCache.size > TOKEN_CACHE_CAPACITY) {
    const oldest = tokenCache.keys().next();
    if (oldest.done) break;
    tokenCache.delete(oldest.value);
  }
}

const pendingCallbacks = new Map<string, Set<HighlightCallback>>();
const inflightKeys = new Set<string>();

export function createChatCodePlugin(): CodeHighlighterPlugin {
  return {
    name: "shiki",
    type: "code-highlighter",
    supportsLanguage(language) {
      return isSupportedHighlightLanguage(language);
    },
    getSupportedLanguages() {
      return [...SUPPORTED_HIGHLIGHT_LANGUAGES] as SupportedLanguages;
    },
    getThemes() {
      // Streamdown 约定返回二元组，两个位置复用同一份配色。
      return [CODE_THEME, CODE_THEME];
    },
    highlight({ code, language }, callback) {
      const lang = (language ?? "").trim().toLowerCase();
      const key = `${lang}\x00${code}`;

      const cached = cacheGet(key);
      if (cached) return cached;

      if (callback) {
        let set = pendingCallbacks.get(key);
        if (!set) {
          set = new Set();
          pendingCallbacks.set(key, set);
        }
        set.add(callback as HighlightCallback);
      }
      if (inflightKeys.has(key)) return null;
      inflightKeys.add(key);

      tokenizeCode(code, language)
        .then((tokens) => {
          const result = tokens as unknown as TokenResult;
          cacheSet(key, result, code.length);
          const set = pendingCallbacks.get(key);
          if (set) {
            for (const cb of set) cb(result);
          }
        })
        .catch((error) => {
          console.error("[chat-code-plugin] 代码高亮失败:", error);
        })
        .finally(() => {
          pendingCallbacks.delete(key);
          inflightKeys.delete(key);
        });

      return null;
    },
  };
}
