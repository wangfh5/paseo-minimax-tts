import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ProviderIcon, ScrollView, SettingsRow, SettingsSelect, TextInput } from "@getpaseo/plugin/client/ui";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { listProviderModels, listProviders, type ProviderModel } from "../shared/tts";

const DEFAULT = "__default";
const TWO_COLUMNS = 400;

type Colors = PluginSurfaceProps["theme"]["colors"];

const providersKey = ["minimax-tts.providers"];
const modelsKey = (provider: string) => ["minimax-tts.models", provider];

const defaultOf = (list: readonly ProviderModel[]) => list.find((m) => m.isDefault) ?? list[0];
const errorText = (e: unknown) => (e ? String((e as Error).message ?? e) : null);

/**
 * Paseo-aligned provider + model + thinking picker, matching Homebot's HarnessPicker:
 * wide layouts show providers on the left and models on the right; narrow layouts drill down;
 * search spans all available providers; older models fold away unless chosen.
 */
export function HarnessPicker({
  provider,
  model,
  thinking,
  onChange,
  disabled,
  colors,
}: {
  provider: string;
  model: string | null;
  thinking: string | null;
  onChange: (provider: string, model: string | null, thinking: string | null) => void;
  disabled?: boolean;
  colors: Colors;
}) {
  const fetchProviders = useRpc(listProviders);
  const fetchModels = useRpc(listProviderModels);
  const providers = useQuery({ queryKey: providersKey, queryFn: () => fetchProviders({}), staleTime: 60_000 });
  const activeProvider = provider || providers.data?.[0]?.id || "";
  const models = useQuery({
    queryKey: modelsKey(activeProvider),
    queryFn: () => fetchModels({ provider: activeProvider }),
    enabled: !!activeProvider,
    staleTime: 60_000,
    retry: false,
  });

  // If no provider was selected yet, pre-fill the first available Paseo provider once discovered.
  useEffect(() => {
    if (!provider && providers.data?.[0]?.id) {
      onChange(providers.data[0].id, null, null);
    }
  }, [provider, providers.data, onChange]);

  const [open, setOpen] = useState(false);
  const list = models.data ?? [];
  const chosen = model ? list.find((m) => m.id === model) : defaultOf(list);
  const triggerLabel = !activeProvider
    ? providers.isLoading
      ? "…"
      : "Select provider"
    : models.isLoading
      ? "…"
      : (chosen?.label ?? model ?? "Default model");

  const levels = chosen?.thinking ?? [];
  const defaultLevel = levels.find((t) => t.id === chosen?.defaultThinking)?.label ?? chosen?.defaultThinking;
  const thinkingOptions = [
    { value: DEFAULT, label: defaultLevel ? `Default (${defaultLevel})` : "Default" },
    ...levels.map((t) => ({ value: t.id, label: t.label })),
  ];
  if (thinking && !levels.some((t) => t.id === thinking)) {
    thinkingOptions.push({ value: thinking, label: thinking });
  }

  const pick = (nextProvider: string, next: ProviderModel, all: readonly ProviderModel[]) => {
    const nextModel = next.id === defaultOf(all)?.id ? null : next.id;
    const keep = nextProvider === activeProvider && thinking && next.thinking.some((t) => t.id === thinking) ? thinking : null;
    onChange(nextProvider, nextModel, keep);
    setOpen(false);
  };

  return (
    <View style={{ gap: 8 }}>
      <SettingsRow label="Model" error={errorText(providers.error) ?? errorText(models.error)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Model: ${triggerLabel}`}
          disabled={disabled}
          onPress={() => setOpen((o) => !o)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 8,
            backgroundColor: colors.surface2,
            opacity: disabled ? 0.5 : 1,
            maxWidth: 260,
          }}
        >
          {activeProvider ? <ProviderIcon provider={activeProvider} size={14} color={colors.foreground} /> : null}
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, flexShrink: 1 }}>
            {triggerLabel}
          </Text>
          <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={colors.foregroundMuted} />
        </Pressable>
      </SettingsRow>
      {open ? (
        <ModelMenu
          provider={activeProvider}
          model={chosen?.id ?? null}
          providers={providers.data ?? []}
          onPick={pick}
          colors={colors}
        />
      ) : null}
      {levels.length > 0 || thinking ? (
        <SettingsSelect
          label="Thinking"
          value={thinking ?? DEFAULT}
          options={thinkingOptions}
          disabled={disabled || models.isLoading}
          onValueChange={(next) => onChange(activeProvider, model, next === DEFAULT ? null : next)}
        />
      ) : null}
    </View>
  );
}

function ModelMenu({
  provider,
  model,
  providers,
  onPick,
  colors,
}: {
  provider: string;
  model: string | null;
  providers: readonly { id: string; label: string }[];
  onPick: (provider: string, model: ProviderModel, all: readonly ProviderModel[]) => void;
  colors: Colors;
}) {
  const fetchModels = useRpc(listProviderModels);
  const [query, setQuery] = useState("");
  const [browsing, setBrowsing] = useState(provider || providers[0]?.id || "");
  const [drilled, setDrilled] = useState<string | null>(provider || null);
  const [width, setWidth] = useState(0);
  const [showLegacy, setShowLegacy] = useState(false);
  const wide = width >= TWO_COLUMNS;
  const q = query.trim().toLowerCase();
  const all = !provider || providers.some((p) => p.id === provider)
    ? providers
    : [{ id: provider, label: provider }, ...providers];
  const currentTarget = wide ? browsing : (drilled ?? browsing);
  const wanted = q ? all.map((p) => p.id) : currentTarget ? [currentTarget] : [];
  const results = useQueries({
    queries: wanted.map((id) => ({
      queryKey: modelsKey(id),
      queryFn: () => fetchModels({ provider: id }),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const resultOf = (id: string) => results[wanted.indexOf(id)];
  const modelsOf = (id: string): readonly ProviderModel[] => resultOf(id)?.data ?? [];
  const label = (id: string) => all.find((p) => p.id === id)?.label ?? id;

  const row = (selected: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: selected ? colors.surface2 : "transparent",
  });
  const muted = { color: colors.foregroundMuted, fontSize: 12 };
  const note = (text: string, danger = false) => (
    <Text style={{ color: danger ? colors.statusDanger : colors.foregroundMuted, fontSize: 12, padding: 12 }}>{text}</Text>
  );

  const modelRow = (id: string, m: ProviderModel, list: readonly ProviderModel[]) => {
    const selected = id === provider && m.id === model;
    return (
      <Pressable
        key={`${id}/${m.id}`}
        accessibilityRole="button"
        accessibilityLabel={`${m.label} (${label(id)})`}
        onPress={() => onPick(id, m, list)}
        style={row(selected)}
      >
        <ProviderIcon provider={id} size={14} color={colors.foreground} />
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13 }}>
            {m.label}
          </Text>
          <Text numberOfLines={1} style={muted}>
            {m.id}
            {m.isDefault ? " · default" : ""}
          </Text>
        </View>
        {selected ? <Icon name="Check" size={14} color={colors.foreground} /> : null}
      </Pressable>
    );
  };

  const modelList = (id: string) => {
    if (!id) return note("No Paseo providers available");
    const r = resultOf(id);
    if (r?.isLoading) return note("Loading models…");
    if (r?.error) return note(errorText(r.error) ?? "", true);
    const list = modelsOf(id);
    const current = list.filter((m) => !m.legacy || (id === provider && m.id === model));
    const older = list.filter((m) => !current.includes(m));
    return (
      <>
        {current.map((m) => modelRow(id, m, list))}
        {older.length === 0 ? null : showLegacy ? (
          older.map((m) => modelRow(id, m, list))
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setShowLegacy(true)} style={row(false)}>
            <Text style={muted}>Show {older.length} older models</Text>
          </Pressable>
        )}
      </>
    );
  };

  const harnessRow = (p: { id: string; label: string }, selected: boolean, onPress: () => void, chevron: boolean) => (
    <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={p.label} onPress={onPress} style={row(selected)}>
      <ProviderIcon provider={p.id} size={16} color={colors.foreground} />
      <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 14, flex: 1 }}>
        {p.label}
      </Text>
      {chevron ? <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} /> : null}
    </Pressable>
  );

  const searchHits = () => {
    const hits = all.flatMap((p) =>
      modelsOf(p.id)
        .filter((m) => `${p.label} ${m.label} ${m.id}`.toLowerCase().includes(q))
        .map((m) => modelRow(p.id, m, modelsOf(p.id))),
    );
    return hits.length ? hits : note(results.some((r) => r.isLoading) ? "Searching…" : "No model matches");
  };

  const browse = (go: () => void) => () => {
    go();
    setShowLegacy(false);
  };

  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 10,
        backgroundColor: colors.surface0,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <Icon name="Search" size={14} color={colors.foregroundMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search models..."
          placeholderTextColor={colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={{ flex: 1, color: colors.foreground, fontSize: 13, paddingVertical: 4 }}
        />
      </View>
      {width === 0 ? null : q ? (
        <ScrollView style={{ maxHeight: 320 }}>{searchHits()}</ScrollView>
      ) : wide ? (
        <View style={{ flexDirection: "row", height: 320 }}>
          <ScrollView
            style={{
              width: Math.min(200, Math.round(width * 0.36)),
              flexGrow: 0,
              borderRightWidth: 1,
              borderRightColor: colors.border,
            }}
          >
            {all.map((p) => harnessRow(p, p.id === browsing, browse(() => setBrowsing(p.id)), false))}
          </ScrollView>
          <ScrollView style={{ flex: 1 }}>
            <Text style={[muted, { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 }]}>{label(browsing)}</Text>
            {modelList(browsing)}
          </ScrollView>
        </View>
      ) : drilled ? (
        <ScrollView style={{ maxHeight: 320 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="All harnesses"
            onPress={() => setDrilled(null)}
            style={[row(false), { paddingVertical: 8 }]}
          >
            <Icon name="ChevronLeft" size={14} color={colors.foregroundMuted} />
            <ProviderIcon provider={drilled} size={14} color={colors.foreground} />
            <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>{label(drilled)}</Text>
          </Pressable>
          {modelList(drilled)}
        </ScrollView>
      ) : (
        <ScrollView style={{ maxHeight: 320 }}>
          {all.map((p) => harnessRow(p, p.id === provider, browse(() => setDrilled(p.id)), true))}
        </ScrollView>
      )}
    </View>
  );
}
