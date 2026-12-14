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
import claudeThumbnail from '@/assets/linksub/claude-thumb.webp'
import deepseekThumbnail from '@/assets/linksub/deepseek-thumb.webp'
import geminiThumbnail from '@/assets/linksub/gemini-thumb.webp'
import gptThumbnail from '@/assets/linksub/gpt-thumb.webp'

import type { Character } from './character'

export type ExportScope = 'single' | 'all'
export type ExportBackground = 'dark' | 'transparent'

export interface CharacterExportMeta {
  id: Character
  label: string
  fileName: string
  approxStandaloneMb: number
  outlineThickness: number
  minPixelRatio?: number
  modelUrl: URL
  thumbUrl: string
}

export const THREE_CDN_VERSION = '0.187.0'

export const CHARACTER_EXPORT_LIST: readonly CharacterExportMeta[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    fileName: 'deepseek.glb',
    approxStandaloneMb: 6,
    outlineThickness: 0.009,
    modelUrl: new URL('../../assets/linksub/deepseek.glb', import.meta.url),
    thumbUrl: deepseekThumbnail,
  },
  {
    id: 'gpt',
    label: 'GPT',
    fileName: 'gpt.glb',
    approxStandaloneMb: 11,
    outlineThickness: 0.0055,
    minPixelRatio: 1.5,
    modelUrl: new URL('../../assets/linksub/gpt.glb', import.meta.url),
    thumbUrl: gptThumbnail,
  },
  {
    id: 'claude',
    label: 'Claude',
    fileName: 'claude.glb',
    approxStandaloneMb: 11,
    outlineThickness: 0.0055,
    minPixelRatio: 1.5,
    modelUrl: new URL('../../assets/linksub/claude.glb', import.meta.url),
    thumbUrl: claudeThumbnail,
  },
  {
    id: 'gemini',
    label: 'Gemini',
    fileName: 'gemini.glb',
    approxStandaloneMb: 11,
    outlineThickness: 0.0055,
    minPixelRatio: 1.5,
    modelUrl: new URL('../../assets/linksub/gemini.glb', import.meta.url),
    thumbUrl: geminiThumbnail,
  },
] as const

export function getCharacterExportMeta(
  character: Character
): CharacterExportMeta {
  const found = CHARACTER_EXPORT_LIST.find((item) => item.id === character)
  return found ?? CHARACTER_EXPORT_LIST[0]
}

export function getEstimatedStandaloneMb(
  scope: ExportScope,
  character: Character
): number {
  if (scope === 'all') {
    return CHARACTER_EXPORT_LIST.reduce(
      (sum, item) => sum + item.approxStandaloneMb,
      0
    )
  }
  return getCharacterExportMeta(character).approxStandaloneMb
}

/**
 * Encodes an ArrayBuffer to Base64 in 3-byte-aligned chunks (32,766 bytes)
 * to avoid call-stack overflow and huge intermediate strings on multi-MB GLBs.
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 32766 // Exact multiple of 3 -> no mid-stream '=' padding.
  const parts: string[] = []
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength))
    let binary = ''
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j])
    }
    parts.push(btoa(binary))
  }
  return parts.join('')
}

function buildBackgroundCss(background: ExportBackground): string {
  if (background === 'transparent') {
    return 'background: transparent;'
  }
  return 'background: radial-gradient(circle at 50% 35%, #273256 0%, #141b33 58%, #0b0f1e 100%);'
}

function buildThreeRuntimeScript(options: {
  characters: readonly CharacterExportMeta[]
  initialCharacter: Character
  embeddedModels?: Record<string, string>
  showPicker: boolean
}): string {
  const configEntries = options.characters.map((item) => ({
    id: item.id,
    label: item.label,
    model: options.embeddedModels ? undefined : `./${item.fileName}`,
    outlineThickness: item.outlineThickness,
    minPixelRatio: item.minPixelRatio ?? null,
  }))

  const embeddedBlock = options.embeddedModels
    ? `const EMBEDDED_GLB_BASE64 = ${JSON.stringify(options.embeddedModels)};

    function decodeBase64ToArrayBuffer(b64) {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes.buffer;
    }`
    : ''

  const loadDataStatement = options.embeddedModels
    ? `const b64 = EMBEDDED_GLB_BASE64[config.id];
      if (!b64) throw new Error('Missing embedded model for ' + config.id);
      const data = decodeBase64ToArrayBuffer(b64);
      const { scene: figure, animations } = await new GLTFLoader().parseAsync(data, '');`
    : `const response = await fetch(config.model, { signal });
      if (!response.ok) throw new Error('Failed to load model: ' + config.model);
      const data = await response.arrayBuffer();
      if (signal.aborted) return null;
      const { scene: figure, animations } = await new GLTFLoader().parseAsync(data, './');`

  const pickerBinding = options.showPicker
    ? `
    const buttons = Array.from(document.querySelectorAll('[data-character]'));
    for (const btn of buttons) {
      btn.addEventListener('click', () => {
        const nextId = btn.dataset.character;
        if (!nextId || nextId === currentId) return;
        for (const item of buttons) {
          item.setAttribute('aria-pressed', String(item.dataset.character === nextId));
        }
        void loadCharacter(nextId);
      });
    }`
    : ''

  return `    import {
      AnimationMixer,
      BackSide,
      DirectionalLight,
      Group,
      HemisphereLight,
      MathUtils,
      Mesh,
      MeshStandardMaterial,
      OrthographicCamera,
      Scene,
      ShaderMaterial,
      SkinnedMesh,
      WebGLRenderer,
    } from 'three';
    import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

    const CHARACTERS = ${JSON.stringify(configEntries, null, 2)};
    ${embeddedBlock}

    const canvas = document.getElementById('character-canvas');
    const statusEl = document.getElementById('character-status');
    let currentId = ${JSON.stringify(options.initialCharacter)};
    let activeController = null;
    let activePlayback = null;
    let angle = 0;
    let dragState = { x: 0, angle: 0 };

    function setAngle(degrees) {
      angle = ((Math.round(degrees) % 360) + 360) % 360;
      canvas.setAttribute('aria-valuenow', String(angle));
      canvas.setAttribute('aria-valuetext', angle + '°');
      activePlayback?.rotate(angle);
    }

    function playScene(targetCanvas, model, camera) {
      const context = targetCanvas.getContext('webgl2', { alpha: true, antialias: true });
      if (!context) {
        model.dispose();
        return null;
      }
      const renderer = new WebGLRenderer({
        canvas: targetCanvas,
        context,
        alpha: true,
        antialias: true,
      });
      const scene = new Scene();
      scene.add(model.object);
      camera.position.z = 11;

      let visible = true;
      let frame = 0;
      let lastTime = 0;
      let elapsed = 0;
      let x = 0;
      let y = 0;
      let targetX = 0;
      let targetY = 0;

      function onPointerMove(event) {
        if (event.pointerType !== 'mouse') return;
        targetX = (event.clientX / window.innerWidth) * 2 - 1;
        targetY = (event.clientY / window.innerHeight) * 2 - 1;
      }

      function draw() {
        model.update(elapsed, x, y);
        renderer.render(scene, camera);
      }

      function animate(now) {
        const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.08) : 0;
        lastTime = now;
        elapsed += dt;
        const easing = 1 - Math.exp(-dt * 5);
        x += (targetX - x) * easing;
        y += (targetY - y) * easing;
        draw();
        frame = requestAnimationFrame(animate);
      }

      function syncPlayback() {
        cancelAnimationFrame(frame);
        lastTime = 0;
        if (visible && !document.hidden && !context.isContextLost()) {
          frame = requestAnimationFrame(animate);
        }
      }

      function resize() {
        const width = targetCanvas.clientWidth;
        const height = targetCanvas.clientHeight;
        if (!width || !height) return;
        const pixelRatio = Math.max(window.devicePixelRatio || 1, model.minPixelRatio || 0);
        const scale = Math.min(pixelRatio, 1.75, 1280 / width);
        renderer.setSize(Math.round(width * scale), Math.round(height * scale), false);
        model.resize(width / height);
        draw();
      }

      const resizeObserver = new ResizeObserver(resize);
      const visibilityObserver = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        syncPlayback();
      });
      resizeObserver.observe(targetCanvas);
      visibilityObserver.observe(targetCanvas);
      document.addEventListener('visibilitychange', syncPlayback);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      resize();
      syncPlayback();

      return {
        draw,
        dispose() {
          cancelAnimationFrame(frame);
          resizeObserver.disconnect();
          visibilityObserver.disconnect();
          document.removeEventListener('visibilitychange', syncPlayback);
          window.removeEventListener('pointermove', onPointerMove);
          model.dispose();
          renderer.dispose();
        },
      };
    }

    async function mountCharacter(config, signal) {
      ${loadDataStatement}
      if (signal.aborted) return null;

      const [greeting] = animations;
      const mixer = new AnimationMixer(figure);
      if (greeting) mixer.clipAction(greeting).play();
      const head = figure.getObjectByName('Head');
      const headTilt = head ? head.rotation.z : 0;

      const meshes = figure
        .getObjectsByProperty('isMesh', true)
        .filter((node) => node instanceof Mesh && node.material instanceof MeshStandardMaterial);
      const materials = new Set(meshes.map((mesh) => mesh.material));
      const porcelain = meshes.find((mesh) => mesh.material.name === 'porcelain');
      const face = porcelain ? porcelain.material.map : null;

      const outline = new ShaderMaterial({
        side: BackSide,
        uniforms: { thickness: { value: config.outlineThickness } },
        vertexShader: \`
          uniform float thickness;
          #include <skinning_pars_vertex>
          void main() {
            vec3 transformed = position + normal * thickness;
            #include <skinbase_vertex>
            #include <skinning_vertex>
            #include <project_vertex>
          }
        \`,
        fragmentShader: \`
          void main() {
            gl_FragColor = vec4(0.10, 0.12, 0.25, 1.0);
          }
        \`,
      });

      for (const mesh of meshes) {
        if (mesh.material.name === 'bib' || mesh.material.name === 'veil') continue;
        if (mesh instanceof SkinnedMesh) {
          const shell = new SkinnedMesh(mesh.geometry, outline);
          shell.bind(mesh.skeleton, mesh.bindMatrix);
          mesh.add(shell);
        } else {
          mesh.add(new Mesh(mesh.geometry, outline));
        }
      }

      const camera = new OrthographicCamera(-4, 4, 3.4, -3.4, 0.1, 30);
      camera.position.y = 0.16;
      const object = new Group();
      const key = new DirectionalLight(0xfff2ea, 2.1);
      key.position.set(-4, 6, 5);
      const rim = new DirectionalLight(0xc1dfff, 2.95);
      rim.position.set(4, 4, -5);
      object.add(figure, key, rim, new HemisphereLight(0xfffaff, 0xffefff, 1.95));

      let yaw = 0;
      const model = {
        object,
        minPixelRatio: config.minPixelRatio || undefined,
        resize(aspect) {
          camera.top = Math.max(3.4, 3.9 / aspect);
          camera.bottom = -camera.top;
          camera.right = camera.top * aspect;
          camera.left = -camera.right;
          camera.updateProjectionMatrix();
        },
        update(time, x, y) {
          if (greeting && greeting.duration > 0) {
            const t = time % greeting.duration;
            mixer.setTime(t);
            if (face) {
              const wink = Math.abs(t - 1.54) - 0.12;
              const jump = Math.abs(t - 3.75) - 0.12;
              const bow = Math.abs(t - 6.4) - 0.18;
              const distance = Math.min(wink, jump, bow);
              const pose = MathUtils.clamp(3 - Math.floor(distance / 0.04), 0, 3);
              const row = Math.floor(pose / 2) + (pose > 0 && distance === wink ? 2 : 0);
              face.offset.set((pose % 2) / 2, row / 4);
            }
          }
          figure.rotation.set(0.035 + y * 0.035, yaw, 0);
          if (head) head.rotation.set(y * 0.045, x * 0.075, headTilt);
        },
        dispose() {
          mixer.stopAllAction();
          mixer.uncacheRoot(figure);
          outline.dispose();
          for (const mesh of meshes) {
            if (mesh instanceof SkinnedMesh) mesh.skeleton.dispose();
            mesh.geometry.dispose();
          }
          for (const material of materials) {
            if (material.map) material.map.dispose();
            material.dispose();
          }
        },
      };

      const playback = playScene(canvas, model, camera);
      if (!playback) return null;
      return {
        ...playback,
        rotate(degrees) {
          yaw = MathUtils.degToRad(degrees);
          playback.draw();
        },
      };
    }

    async function loadCharacter(id) {
      if (activeController) activeController.abort();
      if (activePlayback) {
        activePlayback.dispose();
        activePlayback = null;
      }
      currentId = id;
      setAngle(0);
      const config = CHARACTERS.find((item) => item.id === id) || CHARACTERS[0];
      const controller = new AbortController();
      activeController = controller;
      statusEl.textContent = 'Loading ' + config.label + '...';
      statusEl.hidden = false;
      try {
        const player = await mountCharacter(config, controller.signal);
        if (controller.signal.aborted) {
          player?.dispose();
          return;
        }
        if (!player) {
          statusEl.textContent = 'WebGL2 is required to view this 3D character.';
          return;
        }
        activePlayback = player;
        statusEl.hidden = true;
      } catch (error) {
        if (!controller.signal.aborted) {
          statusEl.textContent = error instanceof Error ? error.message : 'Failed to load 3D model';
        }
      }
    }

    canvas.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      dragState = { x: event.clientX, angle };
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!canvas.hasPointerCapture(event.pointerId) || !event.isPrimary) return;
      const turns = (event.clientX - dragState.x) / canvas.clientWidth;
      setAngle(dragState.angle + turns * 360);
    });
    canvas.addEventListener('keydown', (event) => {
      const map = {
        ArrowLeft: angle - 15,
        ArrowRight: angle + 15,
        ArrowUp: angle + 15,
        ArrowDown: angle - 15,
        Home: 0,
        End: 359,
      };
      if (!Object.hasOwn(map, event.key)) return;
      event.preventDefault();
      setAngle(map[event.key]);
    });
    ${pickerBinding}
    void loadCharacter(currentId);`
}

export function buildHtmlDocument(options: {
  scope: ExportScope
  character: Character
  background: ExportBackground
  embeddedModels?: Record<string, string>
  embeddedThumbs?: Record<string, string>
}): string {
  const characters =
    options.scope === 'all'
      ? CHARACTER_EXPORT_LIST
      : [getCharacterExportMeta(options.character)]
  const title =
    options.scope === 'all'
      ? 'AI 3D Characters Showcase'
      : `${getCharacterExportMeta(options.character).label} 3D Character`
  const showPicker = options.scope === 'all'

  const pickerHtml = showPicker
    ? `    <div class="picker" role="group" aria-label="Choose 3D character">
${characters
  .map((item) => {
    const thumb = options.embeddedThumbs?.[item.id]
    const imgTag = thumb ? `<img src="${thumb}" alt="" />` : ''
    const pressed = item.id === options.character ? 'true' : 'false'
    return `      <button type="button" data-character="${item.id}" aria-pressed="${pressed}">${imgTag}<span>${item.label}</span></button>`
  })
  .join('\n')}
    </div>`
    : ''

  const pickerCss = showPicker
    ? `
    .picker {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.16);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
    }
    .picker button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 38px;
      padding: 0 14px;
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: rgba(255, 255, 255, 0.78);
      font: 600 13px/1 system-ui, -apple-system, sans-serif;
      cursor: pointer;
      transition: background 150ms ease, color 150ms ease;
    }
    .picker button[aria-pressed='true'] {
      background: rgba(255, 255, 255, 0.22);
      color: #ffffff;
    }
    .picker button img {
      width: 24px;
      height: 24px;
      border-radius: 999px;
      object-fit: cover;
    }`
    : ''

  const runtimeScript = buildThreeRuntimeScript({
    characters,
    initialCharacter: options.character,
    embeddedModels: options.embeddedModels,
    showPicker,
  })

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      ${buildBackgroundCss(options.background)}
      font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }
    .stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 16px;
      width: 100%;
      height: 100%;
      padding: 20px;
    }
    .viewport {
      position: relative;
      width: min(92vw, 560px);
      height: min(72vh, 480px);
    }
    #character-canvas {
      display: block;
      width: 100%;
      height: 100%;
      cursor: grab;
      touch-action: pan-y;
      outline: none;
    }
    #character-canvas:active { cursor: grabbing; }
    .status {
      position: absolute;
      left: 50%;
      bottom: 12px;
      transform: translateX(-50%);
      padding: 6px 14px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.72);
      color: #e2e8f0;
      font-size: 12px;
      pointer-events: none;
      white-space: nowrap;
    }${pickerCss}
  </style>
  <script type="importmap">
    {
      "imports": {
        "three": "https://cdn.jsdelivr.net/npm/three@${THREE_CDN_VERSION}/build/three.module.js",
        "three/addons/": "https://cdn.jsdelivr.net/npm/three@${THREE_CDN_VERSION}/examples/jsm/"
      }
    }
  </script>
</head>
<body>
  <div class="stage">
    <div class="viewport">
      <canvas
        id="character-canvas"
        role="slider"
        tabindex="0"
        aria-label="${title}"
        aria-valuemin="0"
        aria-valuemax="359"
        aria-valuenow="0"
        aria-valuetext="0°"
        title="Drag to rotate or use Arrow keys"
      ></canvas>
      <div id="character-status" class="status">Loading...</div>
    </div>
${pickerHtml}
  </div>
  <script type="module">
${runtimeScript}
  </script>
</body>
</html>
`
}

export function buildReactComponentCode(options: {
  scope: ExportScope
  character: Character
}): string {
  const characters =
    options.scope === 'all'
      ? CHARACTER_EXPORT_LIST
      : [getCharacterExportMeta(options.character)]
  const characterEntries = characters
    .map(
      (item) =>
        `  ${item.id}: { label: '${item.label}', url: './${item.fileName}', outlineThickness: ${item.outlineThickness}${item.minPixelRatio ? `, minPixelRatio: ${item.minPixelRatio}` : ''} },`
    )
    .join('\n')

  const typeUnion = characters.map((item) => `'${item.id}'`).join(' | ')

  return `// Install dependency: npm install three @types/three
// Place the downloaded .glb file(s) in your public/ folder (or pass custom URLs).
import { useEffect, useRef, useState } from 'react'
import {
  AnimationMixer,
  BackSide,
  type BufferGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  SkinnedMesh,
  WebGLRenderer,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export type CharacterId = ${typeUnion}

const CHARACTERS: Record<
  CharacterId,
  { label: string; url: string; outlineThickness: number; minPixelRatio?: number }
> = {
${characterEntries}
}

export function Character3DShowcase(props: {
  initialCharacter?: CharacterId
  modelUrls?: Partial<Record<CharacterId, string>>
  className?: string
}) {
  const [character, setCharacter] = useState<CharacterId>(
    props.initialCharacter ?? '${options.character}'
  )
  const [angle, setAngle] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rotateRef = useRef<(degrees: number) => void>(() => {})
  const dragRef = useRef({ x: 0, angle: 0 })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const cfg = CHARACTERS[character]
    const modelUrl = props.modelUrls?.[character] ?? cfg.url
    const controller = new AbortController()
    let disposeScene: (() => void) | undefined

    void (async () => {
      const response = await fetch(modelUrl, { signal: controller.signal })
      if (!response.ok || controller.signal.aborted) return
      const buffer = await response.arrayBuffer()
      if (controller.signal.aborted) return
      const { scene: figure, animations } = await new GLTFLoader().parseAsync(
        buffer,
        './'
      )
      if (controller.signal.aborted) return

      const context = canvas.getContext('webgl2', { alpha: true, antialias: true })
      if (!context) return
      const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true })

      const [greeting] = animations
      const mixer = new AnimationMixer(figure)
      if (greeting) mixer.clipAction(greeting).play()
      const head = figure.getObjectByName('Head')
      const headTilt = head?.rotation.z ?? 0
      const meshes = figure
        .getObjectsByProperty('isMesh', true)
        .filter(
          (node): node is Mesh<BufferGeometry, MeshStandardMaterial> =>
            node instanceof Mesh && node.material instanceof MeshStandardMaterial
        )
      const materials = new Set(meshes.map((m) => m.material))
      const face = meshes.find((m) => m.material.name === 'porcelain')?.material.map

      const outline = new ShaderMaterial({
        side: BackSide,
        uniforms: { thickness: { value: cfg.outlineThickness } },
        vertexShader: \`
          uniform float thickness;
          #include <skinning_pars_vertex>
          void main() {
            vec3 transformed = position + normal * thickness;
            #include <skinbase_vertex>
            #include <skinning_vertex>
            #include <project_vertex>
          }
        \`,
        fragmentShader: 'void main() { gl_FragColor = vec4(0.10, 0.12, 0.25, 1.0); }',
      })

      for (const mesh of meshes) {
        if (mesh.material.name === 'bib' || mesh.material.name === 'veil') continue
        if (mesh instanceof SkinnedMesh) {
          const shell = new SkinnedMesh(mesh.geometry, outline)
          shell.bind(mesh.skeleton, mesh.bindMatrix)
          mesh.add(shell)
        } else {
          mesh.add(new Mesh(mesh.geometry, outline))
        }
      }

      const camera = new OrthographicCamera(-4, 4, 3.4, -3.4, 0.1, 30)
      camera.position.set(0, 0.16, 11)
      const root = new Group()
      const key = new DirectionalLight(0xfff2ea, 2.1)
      key.position.set(-4, 6, 5)
      const rim = new DirectionalLight(0xc1dfff, 2.95)
      rim.position.set(4, 4, -5)
      root.add(figure, key, rim, new HemisphereLight(0xfffaff, 0xffefff, 1.95))

      const scene = new Scene()
      scene.add(root)

      let yaw = 0
      let frame = 0
      let lastTime = 0
      let elapsed = 0
      let x = 0
      let y = 0
      let targetX = 0
      let targetY = 0

      const draw = () => {
        if (greeting && greeting.duration > 0) {
          const t = elapsed % greeting.duration
          mixer.setTime(t)
          if (face) {
            const wink = Math.abs(t - 1.54) - 0.12
            const jump = Math.abs(t - 3.75) - 0.12
            const bow = Math.abs(t - 6.4) - 0.18
            const distance = Math.min(wink, jump, bow)
            const pose = MathUtils.clamp(3 - Math.floor(distance / 0.04), 0, 3)
            const row = Math.floor(pose / 2) + (pose > 0 && distance === wink ? 2 : 0)
            face.offset.set((pose % 2) / 2, row / 4)
          }
        }
        figure.rotation.set(0.035 + y * 0.035, yaw, 0)
        if (head) head.rotation.set(y * 0.045, x * 0.075, headTilt)
        renderer.render(scene, camera)
      }

      rotateRef.current = (degrees: number) => {
        yaw = MathUtils.degToRad(degrees)
        draw()
      }

      const resize = () => {
        const w = canvas.clientWidth
        const h = canvas.clientHeight
        if (!w || !h) return
        const ratio = Math.max(window.devicePixelRatio || 1, cfg.minPixelRatio ?? 0)
        const scale = Math.min(ratio, 1.75, 1280 / w)
        renderer.setSize(Math.round(w * scale), Math.round(h * scale), false)
        const aspect = w / h
        camera.top = Math.max(3.4, 3.9 / aspect)
        camera.bottom = -camera.top
        camera.right = camera.top * aspect
        camera.left = -camera.right
        camera.updateProjectionMatrix()
        draw()
      }

      const onPointerMove = (event: PointerEvent) => {
        if (event.pointerType !== 'mouse') return
        targetX = (event.clientX / window.innerWidth) * 2 - 1
        targetY = (event.clientY / window.innerHeight) * 2 - 1
      }

      const animate = (now: number) => {
        const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.08) : 0
        lastTime = now
        elapsed += dt
        const easing = 1 - Math.exp(-dt * 5)
        x += (targetX - x) * easing
        y += (targetY - y) * easing
        draw()
        frame = requestAnimationFrame(animate)
      }

      const resizeObserver = new ResizeObserver(resize)
      resizeObserver.observe(canvas)
      window.addEventListener('pointermove', onPointerMove, { passive: true })
      resize()
      frame = requestAnimationFrame(animate)

      disposeScene = () => {
        cancelAnimationFrame(frame)
        resizeObserver.disconnect()
        window.removeEventListener('pointermove', onPointerMove)
        mixer.stopAllAction()
        mixer.uncacheRoot(figure)
        outline.dispose()
        for (const m of meshes) {
          if (m instanceof SkinnedMesh) m.skeleton.dispose()
          m.geometry.dispose()
        }
        for (const mat of materials) {
          mat.map?.dispose()
          mat.dispose()
        }
        renderer.dispose()
      }
    })()

    return () => {
      controller.abort()
      disposeScene?.()
    }
  }, [character, props.modelUrls])

  const rotate = (degrees: number) => {
    const next = ((Math.round(degrees) % 360) + 360) % 360
    setAngle(next)
    rotateRef.current(next)
  }

  return (
    <div className={props.className} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
      <canvas
        ref={canvasRef}
        role='slider'
        tabIndex={0}
        aria-label={CHARACTERS[character].label}
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={angle}
        style={{ width: 420, height: 360, maxWidth: '100%', cursor: 'grab' }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          dragRef.current = { x: event.clientX, angle }
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          const turns = (event.clientX - dragRef.current.x) / event.currentTarget.clientWidth
          rotate(dragRef.current.angle + turns * 360)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') { event.preventDefault(); rotate(angle - 15) }
          if (event.key === 'ArrowRight') { event.preventDefault(); rotate(angle + 15) }
          if (event.key === 'Home') { event.preventDefault(); rotate(0) }
        }}
      />
      ${
        options.scope === 'all'
          ? `<div style={{ display: 'flex', gap: 8 }}>
        {(Object.keys(CHARACTERS) as CharacterId[]).map((id) => (
          <button
            key={id}
            type='button'
            aria-pressed={character === id}
            onClick={() => {
              setAngle(0)
              setCharacter(id)
            }}
          >
            {CHARACTERS[id].label}
          </button>
        ))}
      </div>`
          : ''
      }
    </div>
  )
}
`
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

async function fetchAsDataUrl(
  url: string,
  signal?: AbortSignal
): Promise<string> {
  const res = await fetch(url, { signal })
  if (!res.ok) {
    throw new Error(`Failed to fetch asset (${res.status})`)
  }
  const contentType = res.headers.get('content-type') || 'image/webp'
  const buffer = await res.arrayBuffer()
  return `data:${contentType};base64,${arrayBufferToBase64(buffer)}`
}

export async function exportStandaloneHtmlFile(options: {
  scope: ExportScope
  character: Character
  background: ExportBackground
  signal?: AbortSignal
  onProgress?: (completed: number, total: number) => void
}): Promise<{ fileName: string; sizeBytes: number }> {
  const targets =
    options.scope === 'all'
      ? CHARACTER_EXPORT_LIST
      : [getCharacterExportMeta(options.character)]
  const embeddedModels: Record<string, string> = {}
  const embeddedThumbs: Record<string, string> = {}

  let completed = 0
  options.onProgress?.(0, targets.length)

  for (const item of targets) {
    const res = await fetch(item.modelUrl, { signal: options.signal })
    if (!res.ok) {
      throw new Error(`Failed to load 3D model for ${item.label}`)
    }
    const buffer = await res.arrayBuffer()
    if (options.signal?.aborted) {
      throw new DOMException('Export aborted', 'AbortError')
    }
    embeddedModels[item.id] = arrayBufferToBase64(buffer)
    if (options.scope === 'all') {
      try {
        embeddedThumbs[item.id] = await fetchAsDataUrl(
          item.thumbUrl,
          options.signal
        )
      } catch {
        // Thumbnails are optional decorative icons; proceed without them if unavailable.
      }
    }
    completed++
    options.onProgress?.(completed, targets.length)
  }

  const html = buildHtmlDocument({
    scope: options.scope,
    character: options.character,
    background: options.background,
    embeddedModels,
    embeddedThumbs: options.scope === 'all' ? embeddedThumbs : undefined,
  })
  const fileName =
    options.scope === 'all'
      ? 'ai-3d-characters-all.html'
      : `${options.character}-3d-character.html`
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  triggerDownload(blob, fileName)
  return { fileName, sizeBytes: blob.size }
}

export async function downloadCharacterModelFiles(options: {
  scope: ExportScope
  character: Character
  signal?: AbortSignal
}): Promise<number> {
  const targets =
    options.scope === 'all'
      ? CHARACTER_EXPORT_LIST
      : [getCharacterExportMeta(options.character)]
  for (const item of targets) {
    const res = await fetch(item.modelUrl, { signal: options.signal })
    if (!res.ok) {
      throw new Error(`Failed to download ${item.fileName}`)
    }
    const blob = await res.blob()
    triggerDownload(blob, item.fileName)
  }
  return targets.length
}
