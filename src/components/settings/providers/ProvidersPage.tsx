import { useState } from "react";
import { Plus, Server } from "lucide-react";
import { useAhaSettings } from "../use-aha-settings";
import { Section } from "../Section";
import { EmptyState } from "../../ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../ui/tabs";
import { Button } from "../../ui/button";
import type { ModelCategory } from "../../../types";
import {
  CATEGORY_DEFS,
  PURPOSE_DEFS,
  createEntry,
  entriesForCategory,
  getPurposeBinding,
  entryUsageTitles,
  patchLibraryEntry,
  removeLibraryEntry,
} from "./model-library";
import { ModelEntryCard } from "./ModelEntryCard";
import { PurposeSelect } from "./PurposeSelect";

export function ProvidersPage({ initialCategory = "text" }: { initialCategory?: ModelCategory }) {
  const { settings, updateSettings } = useAhaSettings();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  if (!settings) return null;

  function addModel(category: ModelCategory) {
    const entry = createEntry(category);
    updateSettings(
      (prev) => ({ ...prev, modelLibrary: [entry, ...prev.modelLibrary] }),
      "model:" + entry.id,
    );
    setExpandedId(entry.id);
  }

  return (
    <Tabs className="@container" defaultValue={initialCategory}>
      <TabsList
        aria-label="模型服务分类"
        className="grid h-auto w-full grid-cols-2 @xs:grid-cols-4 @lg:w-fit"
      >
        {CATEGORY_DEFS.map((def) => (
          <TabsTrigger
            key={def.category}
            value={def.category}
            className="h-control-md px-1 @lg:px-4"
          >
            {def.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {CATEGORY_DEFS.map((def) => {
        const entries = entriesForCategory(settings.modelLibrary, def.category);
        const enabled = entries.filter((entry) => entry.enabled);
        const purposes = PURPOSE_DEFS.filter((purpose) => purpose.category === def.category);
        const bound = purposes.some((def) => getPurposeBinding(settings, def.kind));
        return (
          <TabsContent key={def.category} value={def.category} className="mt-6 space-y-6">
            <Section
              title={def.label + "模型"}
              aside={
                <Button size="sm" className="ms-auto" onClick={() => addModel(def.category)}>
                  <Plus aria-hidden />
                  添加模型
                </Button>
              }
            >
              {!entries.length ? (
                <EmptyState
                  icon={<Server />}
                  title="尚未添加模型"
                  description={"添加后可用于" + purposes.map((def) => def.title).join("、") + "。"}
                  className="rounded-lg border border-dashed border-border bg-background py-8"
                />
              ) : (
                <div className="space-y-2">
                  {entries.map((entry) => (
                    <ModelEntryCard
                      key={entry.id}
                      entry={entry}
                      def={def}
                      expanded={expandedId === entry.id}
                      usageTitles={entryUsageTitles(settings, entry)}
                      onToggleExpand={() =>
                        setExpandedId(expandedId === entry.id ? null : entry.id)
                      }
                      onPatch={(patch) =>
                        updateSettings(
                          (prev) => patchLibraryEntry(prev, entry.id, patch),
                          "model:" + entry.id,
                        )
                      }
                      onRemove={() => updateSettings((prev) => removeLibraryEntry(prev, entry.id))}
                    />
                  ))}
                </div>
              )}
            </Section>
            {(enabled.length > 0 || bound) && (
              <Section title="模型用途">
                <div
                  aria-label="模型用途"
                  role="group"
                  className="divide-y divide-border-subtle border-y border-border-subtle"
                >
                  {purposes.map((purpose) => (
                    <PurposeSelect key={purpose.kind} def={purpose} entries={enabled} />
                  ))}
                </div>
              </Section>
            )}
          </TabsContent>
        );
      })}
    </Tabs>
  );
}
