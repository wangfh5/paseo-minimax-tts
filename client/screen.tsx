import { useCallback, useEffect, useState } from "react";
import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsSelect } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pressable, ScrollView, Text, TextInput, View, type TextStyle, type ViewStyle } from "react-native";
import {
  cleanBackendOptions,
  cleanModeOptions,
  clearCache,
  defaultCleanPrompt,
  defaults,
  getCacheStats,
  getSettings,
  listMinimaxModels,
  modeOptions,
  saveSettings,
  type CleanMode,
  type Mode,
  type PublicSettings,
} from "../shared/tts";
import { Button, Segmented } from "./controls";
import { HarnessPicker } from "./harness";

const hints: Record<Mode, string> = {
  off: "Speech is generated only when you press Play.",
  synthesize: "Generate speech for each new reply right away so Play is instant. Billed even if you never play it.",
  play: "Generate and play each new reply automatically. Incurs MiniMax charges.",
};

const cleanHints: Record<CleanMode, string> = {
  off: "Use built-in rule-based cleaning only (zero latency).",
  smart: "Use an LLM only when the raw reply contains code, machine IDs, tables, math, or dense symbols; plain prose stays instant.",
  always: "Rewrite every reply for speech with an LLM before synthesis.",
};

const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB`;
const parseLimit = (text: string) => (/^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 100000 ? Number(text) : null);

const settingsKeys: ReadonlyArray<keyof PublicSettings> = [
  "model",
  "voice",
  "region",
  "auto",
  "cacheMb",
  "cleanMode",
  "cleanBackend",
  "cleanMinimaxModel",
  "cleanProvider",
  "cleanModel",
  "cleanThinking",
  "cleanPrompt",
];

export function Screen({ theme, layout }: PluginSurfaceProps) {
  const get = useRpc(getSettings);
  const save = useRpc(saveSettings);
  const getStats = useRpc(getCacheStats);
  const clear = useRpc(clearCache);
  const fetchMinimaxModels = useRpc(listMinimaxModels);

  const query = useQuery({ queryKey: ["minimax-settings"], queryFn: () => get({}) });
  const stats = useQuery({ queryKey: ["minimax-cache"], queryFn: () => getStats({}) });

  const [form, setForm] = useState<PublicSettings>(defaults);
  const [limit, setLimit] = useState(String(defaults.cacheMb));
  const [confirming, setConfirming] = useState(false);
  const [key, setKey] = useState("");
  const [status, setStatus] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);

  useEffect(() => {
    if (query.data) {
      const { hasKey: _hasKey, ...rest } = query.data;
      setForm(rest);
      setLimit(String(rest.cacheMb));
    }
  }, [query.data]);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(timer);
  }, [confirming]);

  const saved = query.data;
  const minimaxModels = useQuery({
    queryKey: ["minimax-text-models", form.region, saved?.hasKey ?? false],
    queryFn: () => fetchMinimaxModels({ region: form.region }),
    enabled: form.cleanMode !== "off" && form.cleanBackend === "minimax" && !!saved?.hasKey,
    staleTime: 60_000,
    retry: false,
  });

  const saving = useMutation({
    mutationFn: () => save({ ...form, apiKey: key }),
    onSuccess: () => {
      setKey("");
      setStatus("");
      void query.refetch();
      void stats.refetch();
      void minimaxModels.refetch();
    },
    onError: (e) => setStatus(e.message),
  });
  const clearing = useMutation({
    mutationFn: () => clear({}),
    onSuccess: () => {
      setConfirming(false);
      void stats.refetch();
    },
    onError: (e) => setStatus(e.message),
  });

  const handleHarnessChange = useCallback(
    (cleanProvider: string, cleanModel: string | null, cleanThinking: string | null) => {
      setForm((prev) => ({ ...prev, cleanProvider, cleanModel, cleanThinking }));
    },
    [],
  );

  const c = theme.colors;
  const dirty = !!saved && (!!key || settingsKeys.some((k) => form[k] !== saved[k]));
  const limitOk = parseLimit(limit) !== null;
  const error = status || query.error?.message;
  const text: TextStyle = { color: c.foreground };
  const muted: TextStyle = { color: c.foregroundMuted, fontSize: 13 };
  const card: ViewStyle = { backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border, borderRadius: 12, padding: 16, gap: 14 };
  const subcard: ViewStyle = { backgroundColor: c.surface0, borderWidth: 1, borderColor: c.border, borderRadius: 10, padding: 12, gap: 12 };
  const input: TextStyle = { ...text, padding: 10, borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface0 };
  const button = (label: string, fn: () => void, disabled = false, primary = false) => (
    <Button theme={theme} label={label} onPress={fn} disabled={disabled} primary={primary} />
  );
  const field = (label: string, child: React.ReactNode, aside?: React.ReactNode) => (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ ...text, fontWeight: "500" }}>{label}</Text>
        {aside}
      </View>
      {child}
    </View>
  );

  const liveMinimaxModels = minimaxModels.data?.models ?? [];
  const minimaxSelectOptions = liveMinimaxModels.map((id) => ({ value: id, label: id }));
  if (form.cleanMinimaxModel && liveMinimaxModels.length > 0 && !liveMinimaxModels.includes(form.cleanMinimaxModel)) {
    minimaxSelectOptions.push({ value: form.cleanMinimaxModel, label: form.cleanMinimaxModel });
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.surface0 }} contentContainerStyle={{ padding: layout.compact ? 16 : 24 }}>
      <View style={{ width: "100%", maxWidth: 640, alignSelf: "center", gap: 20 }}>
        <View style={{ gap: 4 }}>
          <Text style={{ ...text, fontSize: 22, fontWeight: "600" }}>MiniMax speech</Text>
          <Text style={muted}>Reads the final reply of each agent turn aloud.</Text>
        </View>
        <View style={card}>
          {field(
            "API key",
            <TextInput
              accessibilityLabel="MiniMax API key"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={key}
              onChangeText={setKey}
              placeholder={saved?.hasKey ? "Saved — paste a new key to replace it" : "Paste your MiniMax API key"}
              placeholderTextColor={c.foregroundMuted}
              style={input}
            />,
            saved?.hasKey && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void save({ ...form, clearKey: true })
                    .then(() => {
                      setKey("");
                      void query.refetch();
                    })
                    .catch((e) => setStatus(e.message));
                }}
              >
                <Text style={{ color: c.statusDanger, fontSize: 13 }}>Remove saved key</Text>
              </Pressable>
            ),
          )}

          {field(
            "Automatic speech",
            <>
              <Segmented theme={theme} value={form.auto} options={modeOptions} onChange={(auto) => setForm({ ...form, auto })} />
              <Text style={muted}>{hints[form.auto]} Default for every chat; a chat can override it from its player row.</Text>
            </>,
          )}

          {field(
            "Speech cleaning (LLM)",
            <>
              <Segmented
                theme={theme}
                value={form.cleanMode}
                options={cleanModeOptions}
                onChange={(cleanMode) => setForm({ ...form, cleanMode })}
              />
              <Text style={muted}>{cleanHints[form.cleanMode]}</Text>
              {form.cleanMode !== "off" && (
                <View style={subcard}>
                  {field(
                    "Cleaning backend",
                    <Segmented
                      theme={theme}
                      value={form.cleanBackend}
                      options={cleanBackendOptions}
                      onChange={(cleanBackend) => setForm({ ...form, cleanBackend })}
                    />,
                  )}
                  {form.cleanBackend === "minimax" ? (
                    liveMinimaxModels.length > 0 ? (
                      <SettingsSelect
                        label="Text model"
                        value={form.cleanMinimaxModel || liveMinimaxModels[0]}
                        options={minimaxSelectOptions}
                        onValueChange={(cleanMinimaxModel) => setForm({ ...form, cleanMinimaxModel })}
                      />
                    ) : (
                      field(
                        "Text model",
                        <>
                          <TextInput
                            accessibilityLabel="MiniMax text model"
                            autoCapitalize="none"
                            autoCorrect={false}
                            value={form.cleanMinimaxModel}
                            onChangeText={(cleanMinimaxModel) => setForm({ ...form, cleanMinimaxModel })}
                            placeholder="MiniMax-M3.1-Flash"
                            placeholderTextColor={c.foregroundMuted}
                            style={input}
                          />
                          <Text style={muted}>
                            {!saved?.hasKey
                              ? "Save your MiniMax API key to load available text models automatically."
                              : minimaxModels.isLoading
                                ? "Loading MiniMax text models…"
                                : minimaxModels.data?.error || "Reuses your saved MiniMax API key."}
                          </Text>
                        </>,
                      )
                    )
                  ) : (
                    <HarnessPicker
                      provider={form.cleanProvider}
                      model={form.cleanModel}
                      thinking={form.cleanThinking}
                      onChange={handleHarnessChange}
                      colors={c}
                    />
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: showPrompt }}
                    onPress={() => setShowPrompt((v) => !v)}
                  >
                    <Text style={{ ...text, fontSize: 13, fontWeight: "500" }}>
                      {showPrompt ? "▾" : "▸"} Cleaning prompt{form.cleanPrompt.trim() ? " (customized)" : " (default)"}
                    </Text>
                  </Pressable>
                  {showPrompt &&
                    field(
                      "System prompt",
                      <TextInput
                        accessibilityLabel="Cleaning system prompt"
                        multiline
                        value={form.cleanPrompt}
                        onChangeText={(cleanPrompt) => setForm({ ...form, cleanPrompt })}
                        placeholder={defaultCleanPrompt}
                        placeholderTextColor={c.foregroundMuted}
                        style={{ ...input, minHeight: 96, textAlignVertical: "top" }}
                      />,
                      form.cleanPrompt.trim() ? (
                        <Pressable accessibilityRole="button" onPress={() => setForm({ ...form, cleanPrompt: "" })}>
                          <Text style={{ color: c.accent, fontSize: 13 }}>Reset default</Text>
                        </Pressable>
                      ) : undefined,
                    )}
                </View>
              )}
            </>,
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: advanced }}
            onPress={() => setAdvanced(!advanced)}
            style={{ gap: 2 }}
          >
            <Text style={{ ...text, fontWeight: "500" }}>{advanced ? "▾" : "▸"} Advanced</Text>
            {!advanced && (
              <Text numberOfLines={1} style={muted}>
                {form.region === "cn" ? "China" : "Global"} · {form.model} · {form.voice}
              </Text>
            )}
          </Pressable>
          {advanced && (
            <>
              {field(
                "Region",
                <Segmented
                  theme={theme}
                  value={form.region}
                  options={[
                    { label: "China", value: "cn" },
                    { label: "Global", value: "global" },
                  ]}
                  onChange={(region) => setForm({ ...form, region })}
                />,
              )}
              {(["model", "voice"] as const).map((name) => (
                <View key={name}>
                  {field(
                    name === "model" ? "Model" : "Voice ID",
                    <TextInput
                      accessibilityLabel={name}
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={form[name]}
                      onChangeText={(value) => setForm({ ...form, [name]: value })}
                      style={input}
                    />,
                  )}
                </View>
              ))}
            </>
          )}

          {field(
            "Audio cache",
            <>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <Text style={muted}>
                  {stats.data ? `${stats.data.files} file${stats.data.files === 1 ? "" : "s"} · ${megabytes(stats.data.bytes)} used` : "…"}
                </Text>
                {button(
                  clearing.isPending ? "Clearing…" : confirming ? "Tap again to clear" : "Clear cache",
                  () => {
                    if (confirming) clearing.mutate();
                    else setConfirming(true);
                  },
                  !stats.data?.files || clearing.isPending,
                )}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={muted}>Keep at most</Text>
                <TextInput
                  accessibilityLabel="Maximum cache size in MB"
                  keyboardType="number-pad"
                  value={limit}
                  onChangeText={(value) => {
                    setLimit(value);
                    const parsed = parseLimit(value);
                    if (parsed !== null) setForm({ ...form, cacheMb: parsed });
                  }}
                  style={{ ...input, width: 90, paddingVertical: 6 }}
                />
                <Text style={muted}>MB; least recently used audio goes first.</Text>
              </View>
              {!limitOk && <Text style={{ color: c.statusDanger, fontSize: 13 }}>Use a whole number from 1 to 100000.</Text>}
            </>,
          )}

          {!!error && <Text style={{ color: c.statusDanger, fontSize: 13 }}>{error}</Text>}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 12 }}>
            {saving.isSuccess && !dirty && <Text style={{ color: c.statusSuccess, fontSize: 13 }}>Saved</Text>}
            {button(saving.isPending ? "Saving…" : "Save", () => saving.mutate(), !dirty || !limitOk || saving.isPending, true)}
          </View>
        </View>
      </View>
    </ScrollView>
  );
}
