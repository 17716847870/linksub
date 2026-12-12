/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import {
  OrthographicCamera,
  type Object3D,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three'

import { createBlackHole } from './black-hole'
import { createGlass } from './glass'

export function mountScene(
  canvas: HTMLCanvasElement,
  glass: boolean,
  dark: boolean
) {
  const model = glass ? createGlass(dark) : createBlackHole()
  const camera = glass
    ? new PerspectiveCamera(22, 1, 0.1, 30)
    : new OrthographicCamera(-5, 5, 3.25, -3.25, 0.1, 30)
  return playScene(canvas, model, camera)
}

export function playScene(
  canvas: HTMLCanvasElement,
  model: {
    object: Object3D
    update: (elapsed: number, x: number, y: number) => void
    dispose: () => void
    resize?: (aspect: number) => void
  },
  camera: PerspectiveCamera | OrthographicCamera
) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!context) {
    model.dispose()
    return
  }
  const renderer = new WebGLRenderer({
    canvas,
    context,
    alpha: true,
    antialias: true,
  })
  const scene = new Scene()
  scene.add(model.object)
  camera.position.z = 11

  let paused = true
  let visible = false
  let frame = 0
  let lastTime = 0
  let elapsed = 0
  let x = 0
  let y = 0
  let targetX = 0
  let targetY = 0

  function pointer(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return
    targetX = (event.clientX / window.innerWidth) * 2 - 1
    targetY = (event.clientY / window.innerHeight) * 2 - 1
  }

  function draw() {
    model.update(elapsed, x, y)
    renderer.render(scene, camera)
    canvas.dataset.ready = 'true'
  }

  function animate(now: number) {
    const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.08) : 0
    lastTime = now
    elapsed += dt
    const easing = 1 - Math.exp(-dt * 5)
    x += (targetX - x) * easing
    y += (targetY - y) * easing
    draw()
    frame = requestAnimationFrame(animate)
  }

  function syncPlayback() {
    cancelAnimationFrame(frame)
    lastTime = 0
    if (!paused && visible && !document.hidden && !context?.isContextLost()) {
      frame = requestAnimationFrame(animate)
    }
  }

  function resize() {
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height) return
    const scale = Math.min(window.devicePixelRatio, 1.75, 1280 / width)
    renderer.setSize(
      Math.round(width * scale),
      Math.round(height * scale),
      false
    )
    if (camera instanceof PerspectiveCamera) {
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    model.resize?.(width / height)
    draw()
  }

  function contextChanged() {
    if (context?.isContextLost()) delete canvas.dataset.ready
    else resize()
    syncPlayback()
  }

  const sizeObserver = new ResizeObserver(resize)
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    syncPlayback()
  })
  sizeObserver.observe(canvas)
  visibilityObserver.observe(canvas)
  canvas.addEventListener('webglcontextlost', contextChanged)
  canvas.addEventListener('webglcontextrestored', contextChanged)
  document.addEventListener('visibilitychange', syncPlayback)
  window.addEventListener('pointermove', pointer, { passive: true })
  return {
    draw,
    setPaused(value: boolean) {
      paused = value
      syncPlayback()
    },
    dispose() {
      cancelAnimationFrame(frame)
      sizeObserver.disconnect()
      visibilityObserver.disconnect()
      canvas.removeEventListener('webglcontextlost', contextChanged)
      canvas.removeEventListener('webglcontextrestored', contextChanged)
      document.removeEventListener('visibilitychange', syncPlayback)
      window.removeEventListener('pointermove', pointer)
      model.dispose()
      renderer.dispose()
      delete canvas.dataset.ready
    },
  }
}
