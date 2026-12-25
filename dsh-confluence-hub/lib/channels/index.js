// The host supplies the LLM and credential APIs. Keep their module loading
// inside this fiber so other panels also work in a reduced DSH profile.
export function applyChannels(ctx) {
  ctx.inject(['credentials', 'llm'], async scoped => {
    let stopped = false
    let started = false
    let retry
    let unsubscribe
    function stopWaiting() {
      clearInterval(retry)
      unsubscribe?.()
      unsubscribe = undefined
    }
    scoped.effect(() => () => {
      stopped = true
      stopWaiting()
    }, 'workbuddy-channels: provider handoff')

    const pack = await import('./pack.js')
    function acquire() {
      if (stopped || started) return
      // A previous owner may be finishing a credential rotation. Wait for
      // the shared account pool and its model registrations to be released.
      if (scoped.get?.('accountPool')?.listAccountsByProvider) return
      const registered = scoped.llm.listProviders?.() ?? []
      if (registered.some(row => pack.providerIds.includes(row.id))) return
      started = true
      stopWaiting()
      pack.apply(scoped)
    }

    acquire()
    if (started || stopped) return
    // The host sends this event synchronously inside adapter disposal.
    unsubscribe = scoped.on?.('llm/adapters-updated', () => queueMicrotask(acquire))
    retry = setInterval(acquire, 3000)
    retry.unref?.()
  })
}
