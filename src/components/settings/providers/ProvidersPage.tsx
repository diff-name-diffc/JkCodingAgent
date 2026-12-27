import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Server } from "lucide-react";
import { useAhaSettings } from "../use-aha-settings";
import { EmptyState } from "../../ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../ui/tabs";
import { Button } from "../../ui/button";
import type { ModelCategory } from "../../../types";
import { loadProviderPrefs, patchProviderPref, removeProviderPref } from "./provider-prefs";
import {
  CATEGORY_DEFS,
  categoryDef,
  createEntry,
  entriesForCategory,
  entryUsageTitles,
  patchLibraryEntry,
  removeLibraryEntry,
  upsertLibraryEntry,
} from "./model-library";
import { ModelEntryCard } from "./ModelEntryCard";

/**
 * 「模型服务」页：按模型调用方式分标签（对话/视觉/图片/语音/向量），
 * 每个标签页内维护该分类的模型条目（各自独立的 URL / API Key / model），
 * 「模型用途」页从对应分类的条目中引用。
 */
export function ProvidersPage({ initialCategory }: { initialCategory?: ModelCategory }) {
  const store = useAhaSettings();
  const [activeCategory, setActiveCategory] = useState<ModelCategory>(initialCategory ?? "text");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // prefs（最近测试结果）存于 localStorage，非 React 状态；prefsVersion 作为版本号触发重读。
  const [prefsVersion, setPrefsVersion] = useState(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const prefs = useMemo(() => loadProviderPrefs(), [prefsVersion]);

  const tabsListRef = useRef<HTMLDivElement>(null);

  // 分类切换时把选中标签滚入可视区（窄宽横向滚动下保证「选中可见」）。
  useEffect(() => {
    const active = tabsListRef.current?.querySelector('[data-state="active"]');
    active?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [activeCategory]);

  function changePref(id: string, patch: Parameters<typeof patchProviderPref>[1]) {
    patchProviderPref(id, patch);
    setPrefsVersion((v) => v + 1);
  }

  function handleAdd(category: ModelCategory) {
    const entry = createEntry(category);
    store.updateSettings((prev) => upsertLibraryEntry(prev, entry), `model:${entry.id}`);
    setExpandedId(entry.id);
  }

  if (store.loading || !store.settings) {
    return (
      <div className="py-10 text-center text-xs text-muted-foreground" role="status">
        加载中…
      </div>
    );
  }

  const settings = store.settings;

  return (
    <div className="@container space-y-6">
      {/* 标题由设置外壳头部统一承担（去重复标题），此处仅保留描述。 */}
      <p className="text-xs leading-5 text-muted-foreground">
        按模型调用方式分类维护模型（各自独立的地址和密钥），然后在「模型用途」中为各功能选择模型。
      </p>

      <Tabs
        value={activeCategory}
        onValueChange={(value) => setActiveCategory(value as ModelCategory)}
      >
        <TabsList
          ref={tabsListRef}
          aria-label="模型服务分类"
          className="grid h-auto w-full grid-cols-2 @3xs:grid-cols-4 @md:grid-cols-7 @lg:w-fit"
        >
          {CATEGORY_DEFS.map((def) => (
            <TabsTrigger
              key={def.category}
              value={def.category}
              className="h-control-sm px-1 @lg:px-2.5 data-[state=active]:font-semibold"
            >
              {def.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {CATEGORY_DEFS.map((def) => {
          const entries = entriesForCategory(settings.modelLibrary ?? [], def.category);
          return (
            <TabsContent key={def.category} value={def.category}>
              <div className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="min-w-0 grow basis-40 text-xs leading-5 text-muted-foreground">
                    {def.description}
                  </p>
                  <Button type="button" size="sm" onClick={() => handleAdd(def.category)}>
                    <Plus aria-hidden="true" />
                    添加模型
                  </Button>
                </div>

                {entries.length === 0 ? (
                  <EmptyState
                    className="rounded-xl border border-dashed border-border-subtle bg-card/60 py-8"
                    icon={<Server />}
                    title={`还没有${def.label}。添加一个，即可在「模型用途」中绑定。`}
                    headingLevel="h4"
                    action={
                      <Button type="button" size="sm" onClick={() => handleAdd(def.category)}>
                        添加模型
                      </Button>
                    }
                  />
                ) : (
                  <div className="space-y-2.5">
                    {entries.map((entry) => (
                      <ModelEntryCard
                        key={entry.id}
                        entry={entry}
                        def={categoryDef(entry.category)}
                        expanded={expandedId === entry.id}
                        usageTitles={entryUsageTitles(settings, entry)}
                        testStatus={
                          prefs[entry.id]?.lastTest?.status === "ok"
                            ? "ok"
                            : prefs[entry.id]?.lastTest?.status === "failed"
                              ? "failed"
                              : "untested"
                        }
                        onToggleExpand={() =>
                          setExpandedId((current) => (current === entry.id ? null : entry.id))
                        }
                        onPatch={(patch) =>
                          store.updateSettings(
                            (prev) => patchLibraryEntry(prev, entry.id, patch),
                            `model:${entry.id}`,
                          )
                        }
                        onRemove={() => {
                          store.updateSettings((prev) => removeLibraryEntry(prev, entry.id));
                          removeProviderPref(entry.id);
                          setPrefsVersion((v) => v + 1);
                        }}
                        onTestResult={(status) =>
                          changePref(entry.id, { lastTest: { status, at: Date.now() } })
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            </TabsContent>
          );
        })}
      </Tabs>
    </div>
  );
}
