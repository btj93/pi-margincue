type ModelId = { provider: string; id: string }

/** Prefer the configured reader, then the active session model, then any available model. */
export function selectReader<T extends ModelId>(available: readonly T[], configured?: ModelId, current?: ModelId): T | undefined {
  const find = (wanted?: ModelId) => wanted && available.find((model) => model.provider === wanted.provider && model.id === wanted.id)
  return find(configured) ?? find(current) ?? available[0]
}
