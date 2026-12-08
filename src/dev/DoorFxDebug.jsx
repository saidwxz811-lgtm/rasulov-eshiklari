// Dev-only workbench for the door transition: #/__doorfx (never in a
// production build: App only routes here when import.meta.env.DEV).
// Pick any product and colour, scrub the timeline, or play every door in turn.
// window.__doorfx exposes the same controls to the screenshot scripts.
import { useEffect, useRef, useState } from 'react'
import { allDoorScenes } from '../data/doorScene'
import { DOOR_TIMELINE } from '../motion/tokens'

const scenes = allDoorScenes()

export default function DoorFxDebug() {
  const hostRef = useRef(null)
  const canvasRef = useRef(null)
  const floodRef = useRef(null)
  const veilRef = useRef(null)
  const irisRef = useRef(null)
  const stageRef = useRef(null)
  const playRef = useRef(0)
  const [index, setIndex] = useState(0)
  const [ms, setMs] = useState(900)
  const [ready, setReady] = useState(false)
  const [realOpacity, setRealOpacity] = useState(false)
  const [playing, setPlaying] = useState(false)

  const draw = (i, t, real = realOpacity) => {
    const stage = stageRef.current
    if (!stage) return
    stage.renderAt(scenes[i], t)
    if (!real) rawFrame(t)
  }
  // Show the 3D frame itself, without the veil, iris and flood over it.
  const rawFrame = (t) => {
    hostRef.current.style.opacity = '1'
    veilRef.current.style.opacity = '0'
    irisRef.current.style.opacity = '0'
    if (t < DOOR_TIMELINE.reveal[0]) floodRef.current.style.opacity = '0'
  }

  useEffect(() => {
    let cancelled = false
    import('../components/doorStage.js').then(({ createDoorStage }) => {
      if (cancelled) return
      const stage = createDoorStage(canvasRef.current, hostRef.current, { flood: floodRef.current, veil: veilRef.current, iris: irisRef.current })
      stageRef.current = stage
      stage.warm([scenes[0], scenes.find((s) => s.leaves === 2)], () => {
        if (cancelled) return
        setReady(true)
      })
      window.__doorfx = {
        scenes,
        stage,
        // Render scene `i` at `t` ms once its textures are loaded; `real`
        // keeps the veil, iris and flood as the transition has them.
        async show(i, t, real = false) {
          stage.preload(scenes[i])
          for (let k = 0; k < 200 && !stage.isReady(scenes[i]); k += 1) await new Promise((r) => setTimeout(r, 25))
          stage.renderAt(scenes[i], t)
          await new Promise((r) => requestAnimationFrame(r))
          stage.renderAt(scenes[i], t)
          if (!real) rawFrame(t)
          return stage.isReady(scenes[i])
        },
      }
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(playRef.current)
      stageRef.current?.dispose()
      stageRef.current = null
      delete window.__doorfx
    }
  }, [])

  useEffect(() => {
    if (!ready || playing) return
    stageRef.current.preload(scenes[index])
    draw(index, ms)
    // Redraw once the processed textures arrive.
    const timer = setInterval(() => {
      if (stageRef.current?.isReady(scenes[index])) {
        draw(index, ms)
        clearInterval(timer)
      }
    }, 100)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, index, ms, realOpacity, playing])

  // Play every door, one after another, in real time.
  const playAll = () => {
    if (playing) {
      cancelAnimationFrame(playRef.current)
      setPlaying(false)
      return
    }
    setPlaying(true)
    let i = index
    let start = performance.now()
    stageRef.current.preload(scenes[i])
    const tick = (now) => {
      let t = now - start
      if (t > DOOR_TIMELINE.total + 250) {
        i = (i + 1) % scenes.length
        stageRef.current.preload(scenes[(i + 1) % scenes.length])
        setIndex(i)
        start = now
        t = 0
      }
      setMs(Math.round(Math.min(t, DOOR_TIMELINE.total)))
      draw(i, Math.min(t, DOOR_TIMELINE.total), true)
      playRef.current = requestAnimationFrame(tick)
    }
    playRef.current = requestAnimationFrame(tick)
  }

  const scene = scenes[index]
  return (
    <div className="door-fx-debug" style={{ position: 'fixed', inset: 0, zIndex: 95, background: '#111' }}>
      <div ref={hostRef} className="door-fx__stage" style={{ opacity: 1 }}>
        <canvas ref={canvasRef} className="door-fx__canvas" />
        <div className="door-fx__vignette" />
      </div>
      <div ref={veilRef} className="door-fx__veil" />
      <div ref={irisRef} className="door-fx__iris" />
      <div ref={floodRef} className="door-fx__flood" />
      <div style={{ position: 'absolute', left: 12, right: 12, bottom: 12, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '10px 14px', borderRadius: 12, background: 'rgba(0,0,0,.72)', color: '#f5f2ec', font: '13px/1.3 Manrope, sans-serif' }}>
        <select value={index} onChange={(e) => setIndex(Number(e.target.value))} disabled={playing} style={{ color: '#111', maxWidth: 320 }}>
          {scenes.map((s, i) => (
            <option key={`${s.id}-${s.image}`} value={i}>{`${s.name} — ${s.color} (${s.leaves === 2 ? '2 leaves' : `handle ${s.handleSide}`})`}</option>
          ))}
        </select>
        <input type="range" min="0" max={DOOR_TIMELINE.total} value={ms} onChange={(e) => setMs(Number(e.target.value))} disabled={playing} style={{ flex: '1 1 240px' }} />
        <span style={{ minWidth: 64 }}>{ms} ms</span>
        <label><input type="checkbox" checked={realOpacity} onChange={(e) => setRealOpacity(e.target.checked)} /> overlay fades</label>
        <button type="button" onClick={playAll} disabled={!ready} style={{ padding: '4px 10px', border: '1px solid #f5f2ec', borderRadius: 8 }}>
          {playing ? 'Stop' : 'Play all in turn'}
        </button>
        <span style={{ opacity: 0.7 }}>{ready ? `${index + 1}/${scenes.length} · ${scene.image}` : 'loading…'}</span>
      </div>
    </div>
  )
}
