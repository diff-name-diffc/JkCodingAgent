import { useState } from "react";
import { Plus, Server } from "lucide-react";
import { useAhaSettings } from "../use-aha-settings";
import { Section } from "../Section";
import { EmptyState } from "../../ui/empty-state";
import { Button } from "../../ui/button";
import type { ModelCategory } from "../../../types";
import { createProvider, PURPOSE_DEFS } from "./model-library";
import { ProviderCard } from "./ProviderCard";
import { PurposeSelect } from "./PurposeSelect";

export function ProvidersPage({ initialCategory = "text" }: { initialCategory?: ModelCategory }) {
  const { settings, updateSettings } = useAhaSettings();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  if (!settings) return null;
  const providers = settings.modelProviders ?? [];

  function addProvider() {
    const provider = createProvider();
    updateSettings(
      (prev) => ({
        ...prev,
        modelProviders: [provider, ...(prev.modelProviders ?? [])],
      }),
      "provider:" + provider.id,
    );
    setExpandedId(provider.id);
  }

  return (
    <div className="@container space-y-6">
      <Section
        title="模型服务商"
        description="API 地址与 Key 只在服务商上配置一次，同一服务商可挂载多个模型并分别绑定用途。"
        aside={
          <Button size="sm" className="ms-auto" onClick={addProvider}>
            <Plus aria-hidden />
            添加服务商
          </Button>
        }
      >
        {!providers.length ? (
          <EmptyState
            icon={<Server />}
            title="尚未添加服务商"
            description="添加服务商并填写 API 地址后，即可为同一服务商添加多个模型名称。"
            className="rounded-lg border border-dashed border-border bg-background py-8"
          />
        ) : (
          <div aria-label="服务商列表" className="grid grid-cols-1 gap-3">
            {providers.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                defaultCategory={initialCategory}
                expanded={expandedId === provider.id}
                onToggleExpand={() =>
                  setExpandedId(expandedId === provider.id ? null : provider.id)
                }
              />
            ))}
          </div>
        )}
      </Section>

      <Section
        title="模型用途"
        description="每个用途绑定一个具体模型；服务商或模型停用后需重新选择。"
      >
        <div
          aria-label="模型用途"
          role="group"
          className="divide-y divide-border-subtle border-y border-border-subtle"
        >
          {PURPOSE_DEFS.map((purpose) => (
            <PurposeSelect key={purpose.kind} def={purpose} />
          ))}
        </div>
      </Section>
    </div>
  );
}
