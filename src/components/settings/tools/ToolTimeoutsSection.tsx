import { useAhaSettings } from "../use-aha-settings";
import { useToolCatalog } from "../../../hooks/use-tool-catalog";
import { Section } from "../Section";
import { NumberField } from "../NumberField";
import { Button } from "../../ui/button";
import { patchToolTimeouts, timeoutFields } from "./tool-timeouts";

export function ToolTimeoutsSection() {
  const { settings, updateSettings, saveError } = useAhaSettings();
  const catalog = useToolCatalog();
  if (catalog.error)
    return (
      <div role="alert" className="space-y-3 text-sm text-destructive">
        <p>加载工具目录失败，{String(catalog.error)}</p>
        <Button size="sm" variant="outline" onClick={() => void catalog.refetch()}>
          重试
        </Button>
      </div>
    );
  if (!catalog.data || !settings) return <p role="status">正在加载工具目录…</p>;
  let fields;
  try {
    fields = timeoutFields(catalog.data);
  } catch (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {String(error)}
      </p>
    );
  }

  return (
    <Section
      title="图片工具超时"
      description="适用于所有会话。留空时使用默认值，单次工具调用可在范围内另行指定。"
    >
      <div className="@container">
        <div className="grid gap-4 @xl:grid-cols-3">
          {fields.map(({ key, name, label, min, max, defaultSecs }) => {
            const fieldId = "tool-timeout:" + key;
            return (
              <div key={key} className="space-y-1.5">
                <NumberField
                  label={label + "（秒）"}
                  tip={name}
                  range={{ min, max }}
                  value={settings.toolTimeouts?.[key]}
                  placeholder={"默认 " + defaultSecs + " 秒"}
                  error={saveError?.fieldId === fieldId ? saveError.message : undefined}
                  onCommit={(value) =>
                    updateSettings((prev) => patchToolTimeouts(prev, key, value), fieldId)
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {min}–{max} 秒
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </Section>
  );
}
