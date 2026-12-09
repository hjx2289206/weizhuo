<script setup lang="ts">
import { Chess } from 'chess.js'
import { computed, inject, nextTick, ref, useId, watch } from 'vue'
import {
  ANALYSIS_CURVE_LIMIT, ANALYSIS_GRADES, analysisCurveValue, analysisGrade, analysisLoss, analysisRecommendations,
  analysisRecord, analysisScoreFor, isAnalyzableView, type AnalysisMove, type AnalysisPosition, type BoardAnalyzeAction,
} from '../../shared/boardAnalysis'
import { chessBoard, chessCoordinate } from '../../shared/chess'
import { rewindXiangqiBoard, xiangqiCoordinate, xiangqiInCheck } from '../../shared/xiangqi'
import { GAME_TOOLS } from '../gameTools'
import { keepReplaySelectionVisible, useReplayPlayer } from '../useReplayPlayer'
import type { GameController } from '../useGame'
import AppIcon from './AppIcon.vue'
import ChessBoard from './ChessBoard.vue'
import ReplayStage from './ReplayStage.vue'
import ReplayTimeline from './ReplayTimeline.vue'
import XiangqiBoard from './XiangqiBoard.vue'

const props = defineProps<{ game: GameController; spectator?: boolean }>()
const tools = inject(GAME_TOOLS, null)
const open = !props.spectator && tools ? tools.replayOpen : ref(false)
const comparing = ref(false)
const showDetails = ref(false)
const detailsId = useId()
const submitting = ref(false)
const localError = ref('')
const room = computed(() => {
  const state = props.game.state.value
  return state?.phase === 'finished' && isAnalyzableView(state) ? state : null
})
const record = computed(() => room.value && analysisRecord(room.value))
const moves = computed(() => record.value?.moves ?? [])
const analysis = computed(() => {
  const state = room.value?.boardAnalysis
  return state?.roundId === record.value?.roundId ? state : undefined
})
const running = computed(() => analysis.value?.status === 'running')
const hasResult = computed(() => analysis.value?.status === 'done' || !!analysis.value?.completed)
const mayControl = computed(() => !props.spectator && (room.value?.role === 'player' || room.value?.isHost))
const side = computed(() => props.spectator ? 0 : room.value?.selfSeat ??
  (room.value?.boardAi?.config?.side === 0 ? 1 : 0))
const { step: ply, speed, playing, seek, toggle } = useReplayPlayer(computed(() => moves.value.length))
const history = ref<HTMLElement | null>(null)
keepReplaySelectionVisible(history, ply)
const playedMove = computed(() => moves.value[ply.value - 1])
const perspective = computed(() => room.value?.game === 'chess' ? '白方' : '红方')
const boardPly = computed(() => comparing.value ? Math.max(0, ply.value - 1) : ply.value)

watch(() => record.value?.roundId, () => { open.value = false; seek(0); localError.value = '' })
watch(open, visible => {
  seek(visible ? moves.value.length : 0)
  showDetails.value = visible && window.matchMedia('(min-width: 900px)').matches
})
watch([ply, open], () => { comparing.value = false })
watch(() => analysis.value?.status, status => {
  if (props.spectator && status === 'idle') open.value = false
})
function show(): void {
  open.value = true
}
function toggleComparison(): void {
  playing.value = false
  comparing.value = !comparing.value
  if (comparing.value && !window.matchMedia('(min-width: 900px)').matches) showDetails.value = false
}
async function submit(action: BoardAnalyzeAction): Promise<void> {
  if (submitting.value) return
  localError.value = ''
  submitting.value = true
  if (action === 'start') {
    show()
    await nextTick()
    showDetails.value = true
  }
  try { await props.game.boardAnalyze(action) }
  catch (error) { localError.value = error instanceof Error ? error.message : '分析操作失败' }
  finally { submitting.value = false }
}

const replay = computed(() => {
  if (!open.value) return null
  const state = room.value
  const at = boardPly.value
  if (state?.game === 'chess') {
    const engine = new Chess(state.chess.startFen)
    for (const move of state.chess.moves.slice(0, at)) {
      engine.move({ from: chessCoordinate(move.from), to: chessCoordinate(move.to), promotion: move.promotion })
    }
    return { game: state.game, board: chessBoard(engine), last: state.chess.moves[comparing.value ? ply.value - 1 : at - 1],
      checked: engine.isCheck() ? engine.turn() === 'w' ? 0 : 1 : null }
  }
  if (state?.game === 'xiangqi') {
    const board = rewindXiangqiBoard(state.xiangqi.board, state.xiangqi.moves.slice(at))
    const turn = state.xiangqi.moves[at - 1]?.side === 0 ? 1 : 0
    const last = state.xiangqi.moves[comparing.value ? ply.value - 1 : at - 1]
    return { game: state.game, board, last, checked: xiangqiInCheck(board, turn) ? turn : null }
  }
  return null
})
const byPly = computed(() => new Map(analysis.value?.positions.map(position => [position.ply, position])))
const recommendations = computed(() => room.value
  ? analysisRecommendations(room.value.game, byPly.value, moves.value, ply.value)
  : null)
const overlay = computed(() => {
  if (!comparing.value) return recommendations.value?.next?.move
  const played = recommendations.value?.played
  return played && !played.matches ? played.move : undefined
})
const scoreBefore = computed(() => ply.value > 0 ? byPly.value.get(ply.value - 1) : undefined)
const scoreAfter = computed(() => byPly.value.get(ply.value))
function scoreText(position: AnalysisPosition | undefined): string {
  if (!position) return '—'
  const score = analysisScoreFor(position, 0)
  if (position.mate !== undefined) {
    const favored = score > 0 ? perspective.value : '黑方'
    return position.mate === 0 ? `${favored}已将死对方` : `${favored} ${Math.abs(position.mate)} 步将死`
  }
  return score > 0 ? `+${score}` : String(score)
}
function recommendationText(move: AnalysisMove): string {
  const coordinate = room.value?.game === 'chess' ? chessCoordinate : xiangqiCoordinate
  return `${coordinate(move.from)} → ${coordinate(move.to)}${move.promotion ? `（${{ q: '后', r: '车', b: '象', n: '马' }[move.promotion]}）` : ''}`
}
const grades = computed(() => new Map(moves.value.flatMap(move => {
  const before = byPly.value.get(move.ply - 1), after = byPly.value.get(move.ply)
  const grade = before && after && analysisGrade(analysisLoss(before, after, move.side))
  return grade ? [[move.ply, grade] as const] : []
})))
const keyMoves = computed(() => [...grades.value.keys()].sort((a, b) =>
  grades.value.get(b)!.minimum - grades.value.get(a)!.minimum || a - b).slice(0, 3))
function curveX(step: number) { return 17 + 526 * step / Math.max(1, moves.value.length) }
const curve = computed(() => (analysis.value?.positions ?? []).map(position => ({
  ply: position.ply, x: curveX(position.ply),
  y: 65 - 53 * analysisCurveValue(position) / ANALYSIS_CURVE_LIMIT,
  grade: grades.value.get(position.ply), score: scoreText(position),
})))
const polyline = computed(() => curve.value.map(({ x, y }) => `${x},${y}`).join(' '))
</script>

<template>
  <div v-if="room && (!spectator || (analysis && analysis.status !== 'idle'))" class="analysis-tools">
    <button v-if="!spectator" class="tool-button" type="button" @click="show"><AppIcon name="history" />复盘</button>
    <button v-if="mayControl && !running && analysis?.status !== 'done'" class="tool-button" type="button"
      :disabled="submitting || !game.connected.value || !analysis?.available" :title="analysis?.unavailableReason ?? undefined"
      @click="submit('start')">{{ analysis?.status === 'failed' ? '重新分析' : '分析本局' }}</button>
    <button v-if="(hasResult || running || analysis?.status === 'failed') && (spectator || !open)"
      class="tool-button" type="button" @click="show">{{ running ? `分析 ${analysis?.completed} / ${analysis?.total}` : '查看分析' }}</button>
    <button v-if="mayControl && running && !open" class="tool-button" type="button"
      :disabled="submitting || !game.connected.value" @click="submit('cancel')">取消</button>
    <small v-if="mayControl && !analysis?.available && analysis?.unavailableReason">{{ analysis.unavailableReason }}</small>

    <ReplayStage v-if="open" :title="room.game === 'chess' ? '国际象棋' : '中国象棋'" subtitle="本局复盘" @close="open = false">
      <template #tools>
        <button class="replay-stage-button" type="button" :aria-expanded="showDetails" :aria-controls="detailsId" @click="showDetails = !showDetails">
          <AppIcon name="history" />棋谱与分析
        </button>
      </template>
      <div class="analysis-layout" :class="{ 'analysis-layout--details': showDetails }">
        <div class="analysis-board">
          <ChessBoard v-if="replay?.game === 'chess'" :board="replay.board" :side="side" :selected="null" :targets="[]"
            :last="replay.last" :checked="replay.checked" :recommendation="overlay" disabled />
          <XiangqiBoard v-else-if="replay?.game === 'xiangqi'" :board="replay.board" :side="side" :selected="null" :targets="[]"
            :last="replay.last" :checked="replay.checked" :recommendation="overlay" disabled />
          <div class="analysis-board-meta">
            <strong>{{ comparing ? `第 ${ply} 步前` : ply === 0 ? '初始局面' : ply === moves.length ? '终局' : `第 ${ply} 步后` }}</strong>
            <span v-if="comparing">{{ recommendations?.played?.matches ? '推荐与实走重合' : '实线为实际走法，紫色虚线为引擎推荐' }}</span>
            <span v-else-if="recommendations?.next">紫色虚线为{{ recommendations.next.sideName }}下一步推荐</span>
            <button v-if="comparing" class="replay-stage-button" type="button" @click="toggleComparison">查看走子后</button>
          </div>
        </div>
        <aside v-if="showDetails" :id="detailsId" class="analysis-data" aria-label="棋谱与分析">
          <div class="analysis-status">
            <p v-if="running" role="status">正在分析 {{ analysis?.completed }} / {{ analysis?.total }} 个局面</p>
            <p v-else-if="analysis?.status === 'done'" role="status">引擎已分析 {{ analysis.completed }} 个局面</p>
            <p v-else-if="analysis?.status === 'failed'" class="analysis-error" role="status">分析中断：{{ analysis.error }}</p>
            <p v-else-if="!analysis?.available" role="status">{{ analysis?.unavailableReason }}</p>
            <button v-if="mayControl && running" class="replay-stage-button" type="button" :disabled="submitting || !game.connected.value" @click="submit('cancel')">取消</button>
            <button v-else-if="mayControl && analysis?.status !== 'done'" class="replay-stage-button" type="button"
              :disabled="submitting || !game.connected.value || !analysis?.available"
              @click="submit('start')">{{ analysis?.status === 'failed' ? '重新分析' : '分析本局' }}</button>
          </div>
          <p v-if="localError" class="analysis-error" role="alert">{{ localError }}</p>
          <template v-if="curve.length">
            <h3>局势走势</h3>
            <p class="analysis-axis">{{ perspective }}视角 · 零线上方利于{{ perspective }} · 图线范围 ±{{ ANALYSIS_CURVE_LIMIT }}</p>
            <svg class="analysis-curve" viewBox="0 0 560 130" role="group" aria-label="局势评分曲线">
              <path d="M17 12H543 M17 65H543 M17 118H543" fill="none" stroke="#aeb69b70" />
              <path :d="`M${curveX(ply)} 8V122`" fill="none" stroke="#ebd39b" stroke-dasharray="4 4" />
              <polyline :points="polyline" fill="none" stroke="#e3c785" stroke-width="2.5" />
              <circle v-for="point in curve" :key="point.ply" :cx="point.x" :cy="point.y" :r="point.grade ? 6 : 4"
                :data-grade="point.grade?.id" :stroke="ply === point.ply ? '#fff4cc' : '#1a3025'"
                :stroke-width="ply === point.ply ? 3 : 1" role="button" tabindex="0" :data-ply="point.ply"
                :aria-label="`${point.ply === 0 ? '初始局面' : `第 ${point.ply} 步后`}，评分 ${point.score}${point.grade ? '，' + point.grade.label : ''}`"
                @click="seek(point.ply)" @keydown.enter.prevent="seek(point.ply)" @keydown.space.prevent="seek(point.ply)" />
            </svg>
            <ul class="analysis-legend" aria-label="失误分级">
              <li v-for="grade in ANALYSIS_GRADES" :key="grade.id" :data-grade="grade.id"><i />{{ grade.label }}</li>
            </ul>
            <div v-if="keyMoves.length" class="analysis-key-moves" role="group" aria-label="关键步">
              <button v-for="keyPly in keyMoves" :key="keyPly" type="button" class="replay-stage-button" @click="seek(keyPly)">
                第 {{ keyPly }} 步 · {{ grades.get(keyPly)?.label }}
              </button>
            </div>
          </template>
          <section class="analysis-comparison" aria-label="当前步详情">
            <h3>{{ playedMove ? `第 ${ply} 步` : '初始局面' }}</h3>
            <dl>
              <div v-if="playedMove"><dt>实际走法</dt><dd>{{ playedMove.notation }} · {{ recommendationText(playedMove) }}</dd></div>
              <div v-if="recommendations?.played"><dt>引擎推荐</dt><dd>{{ recommendations.played.matches ? '与实际走法一致' : recommendationText(recommendations.played.move) }}</dd></div>
              <div v-if="!playedMove && recommendations?.next"><dt>引擎推荐</dt><dd>{{ recommendationText(recommendations.next.move) }}</dd></div>
              <div v-if="scoreBefore || scoreAfter"><dt>{{ perspective }}引擎分</dt><dd>{{ playedMove ? `${scoreText(scoreBefore)} → ` : '' }}{{ scoreText(scoreAfter) }}</dd></div>
            </dl>
            <button v-if="recommendations?.played && !comparing" class="replay-stage-button" type="button"
              @click="toggleComparison">在棋盘上比较走法</button>
          </section>
          <h3>行棋记录</h3>
          <ol ref="history" class="analysis-moves" aria-label="本局棋谱">
            <li><button type="button" :aria-current="ply === 0" @click="seek(0)">初始局面</button></li>
            <li v-for="move in moves" :key="move.ply">
              <button type="button" :aria-current="ply === move.ply" :data-ply="move.ply" @click="seek(move.ply)">
                <span>{{ move.ply }}. {{ move.notation }}</span>
                <small v-if="grades.get(move.ply)" :data-grade="grades.get(move.ply)?.id">{{ grades.get(move.ply)?.label }}</small>
              </button>
            </li>
          </ol>
        </aside>
      </div>
      <template #transport>
        <ReplayTimeline :step="ply" :total="moves.length" :speed="speed" :playing="playing" unit="步"
          @seek="seek" @toggle="comparing = false; toggle()" @speed="speed = $event" />
      </template>
    </ReplayStage>
  </div>
</template>

<style scoped>
.analysis-tools, .analysis-status, .analysis-board-meta, .analysis-legend, .analysis-key-moves {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.analysis-tools { min-width: 0; }
.analysis-tools > small { color: #6e624e; overflow-wrap: anywhere; }
.analysis-layout { display: grid; height: 100%; min-height: 0; }
.analysis-board {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  justify-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 0;
  padding: 12px 16px 6px;
}
.analysis-board > svg {
  display: block;
  width: 100%;
  max-width: 780px;
  height: 100%;
  align-self: center;
}
.analysis-board-meta { justify-content: center; min-height: 32px; font-size: 14px; text-align: center; }
.analysis-board-meta > span { color: var(--replay-muted); }
.analysis-board-meta .replay-stage-button { min-height: 34px; }
.analysis-data {
  position: absolute;
  inset: auto 0 0;
  max-height: 78%;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 14px 18px;
  background: #13281e;
  box-shadow: 0 -12px 40px #091a1270;
  border-top: 1px solid var(--replay-edge);
}
.analysis-data :is(h3, p) { margin: 0; overflow-wrap: anywhere; }
.analysis-data h3 { font-size: 17px; }
.analysis-status { margin-bottom: 10px; font-size: 14px; }
.analysis-status:empty { display: none; }
.analysis-axis, .analysis-legend { color: var(--replay-muted); font-size: 13px; }
.analysis-error { color: #ffafa3; }
.analysis-curve { display: block; width: 100%; height: auto; }
.analysis-curve circle { fill: var(--grade-color, #efce83); cursor: pointer; }
.analysis-curve circle:focus-visible { outline: none; stroke: white; stroke-width: 4; }
.analysis-data [data-grade="blunder"] { --grade-color: #ff9c8d; }
.analysis-data [data-grade="mistake"] { --grade-color: #f4b481; }
.analysis-data [data-grade="inaccuracy"] { --grade-color: #e4d189; }
.analysis-legend { padding: 0; margin: 4px 0 8px; list-style: none; }
.analysis-legend i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; background: var(--grade-color); }
.analysis-key-moves button { min-height: 34px; font-size: 13px; }
.analysis-comparison {
  margin: 12px 0;
  padding: 10px 12px;
  border: 1px solid var(--replay-edge);
  border-radius: 12px;
  background: #294031;
}
.analysis-comparison dl { margin: 6px 0; font-size: 14px; }
.analysis-comparison dl div { display: flex; gap: 8px; justify-content: space-between; }
.analysis-comparison dd { margin: 0; text-align: end; font-weight: 600; overflow-wrap: anywhere; }
.analysis-comparison dt { flex: none; color: var(--replay-muted); }
.analysis-moves {
  max-height: 210px;
  overflow-y: auto;
  padding: 0;
  margin: 4px 0 0;
  list-style: none;
  border: 1px solid var(--replay-edge);
  border-radius: 9px;
}
.analysis-moves button {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  min-height: 38px;
  padding: 6px 10px;
  border: 0;
  border-bottom: 1px solid var(--replay-edge);
  background: transparent;
  color: inherit;
  text-align: start;
  font: inherit;
  overflow-wrap: anywhere;
}
.analysis-moves small { color: var(--grade-color); }
.analysis-moves button:focus-visible { outline-offset: -2px; }
.analysis-moves button[aria-current="true"] { background: #dbc49028; }
@media (min-width: 900px) {
  .analysis-layout--details { grid-template-columns: minmax(0, 1fr) clamp(340px, 28vw, 430px); }
  .analysis-data {
    position: static;
    min-height: 0;
    max-height: none;
    border: 0;
    border-left: 1px solid var(--replay-edge);
    box-shadow: none;
  }
}
@media (max-width: 520px), (max-height: 500px) {
  .analysis-board { padding: 7px 5px 4px; }
  .analysis-data { padding: 10px 12px; }
  .analysis-board-meta { font-size: 12px; }
}
</style>
