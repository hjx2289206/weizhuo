import { ref, watch, watchPostEffect, type Ref } from 'vue'

export function useReplayPlayer(total: Readonly<Ref<number>>) {
  const step = ref(0)
  const playing = ref(false)
  const speed = ref(1)

  function seek(next: number) {
    playing.value = false
    step.value = Math.max(0, Math.min(next, total.value))
  }

  function toggle() {
    if (playing.value) {
      playing.value = false
    } else if (total.value > 0) {
      if (step.value === total.value) step.value = 0
      playing.value = true
    }
  }

  watch([playing, speed], ([active, rate], _, onCleanup) => {
    if (!active) return
    const timer = window.setInterval(() => {
      step.value++
      if (step.value >= total.value) playing.value = false
    }, 1000 / rate)
    onCleanup(() => window.clearInterval(timer))
  })
  watch(total, end => { if (step.value > end) seek(end) })
  return { step, speed, playing, seek, toggle }
}

/** Move only the history list, so playing a replay never scrolls the whole dialog. */
export function keepReplaySelectionVisible(list: Readonly<Ref<HTMLElement | null>>, step: Readonly<Ref<number>>) {
  watchPostEffect(() => {
    const rows = list.value
    const current = rows?.children[step.value]
    if (!rows || !current) return
    const { top, bottom } = current.getBoundingClientRect()
    const start = rows.getBoundingClientRect().top + rows.clientTop
    const end = start + rows.clientHeight
    if (top < start) rows.scrollTop -= start - top
    else if (bottom > end) rows.scrollTop += bottom - end
  })
}
