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
  ShaderMaterial,
  SkinnedMesh,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

import { playScene } from './scene'

const characterModels = {
  deepseek: new URL('../../assets/linksub/deepseek.glb', import.meta.url),
  gpt: new URL('../../assets/linksub/gpt.glb', import.meta.url),
  claude: new URL('../../assets/linksub/claude.glb', import.meta.url),
  gemini: new URL('../../assets/linksub/gemini.glb', import.meta.url),
}

export type Character = keyof typeof characterModels

export async function mountCharacter(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  character: Character,
  onReady: () => void
) {
  // Cancel the network transfer too when the user picks another character.
  const url = characterModels[character]
  const response = await fetch(url, { signal, priority: 'low' })
  if (!response.ok) return
  const data = await response.arrayBuffer()
  if (signal.aborted) return
  const { scene: figure, animations } = await new GLTFLoader().parseAsync(
    data,
    new URL('.', url).href
  )
  const [greeting] = animations
  const mixer = new AnimationMixer(figure)
  mixer.clipAction(greeting).play()
  const head = figure.getObjectByName('Head')
  const headTilt = head?.rotation.z ?? 0
  const meshes = figure
    .getObjectsByProperty('isMesh', true)
    .filter(
      (node): node is Mesh<BufferGeometry, MeshStandardMaterial> =>
        node instanceof Mesh && node.material instanceof MeshStandardMaterial
    )
  const materials = new Set(meshes.map((mesh) => mesh.material))
  const face = meshes.find((mesh) => mesh.material.name === 'porcelain')
    ?.material.map

  // Open fabric panels and wing membranes have their own edge trim.
  const outline = new ShaderMaterial({
    side: BackSide,
    uniforms: {
      thickness: { value: character === 'deepseek' ? 0.009 : 0.0055 },
    },
    vertexShader: `
      uniform float thickness;
      #include <skinning_pars_vertex>
      void main() {
        vec3 transformed = position + normal * thickness;
        #include <skinbase_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
      }
    `,
    fragmentShader: `
      void main() {
        gl_FragColor = vec4(0.10, 0.12, 0.25, 1.0);
      }
    `,
  })
  for (const mesh of meshes) {
    if (mesh.material.name === 'bib' || mesh.material.name === 'veil') continue
    if (mesh instanceof SkinnedMesh) {
      // The sleeve outline must bend with the same elbow and wrist bones.
      const shell = new SkinnedMesh(mesh.geometry, outline)
      shell.bind(mesh.skeleton, mesh.bindMatrix)
      mesh.add(shell)
    } else {
      mesh.add(new Mesh(mesh.geometry, outline))
    }
  }
  const camera = new OrthographicCamera(-4, 4, 3.4, -3.4, 0.1, 30)
  camera.position.y = 0.16
  const object = new Group()
  const key = new DirectionalLight(0xfff2ea, 2.1)
  key.position.set(-4, 6, 5)
  const rim = new DirectionalLight(0xc1dfff, 2.95)
  rim.position.set(4, 4, -5)
  object.add(figure, key, rim, new HemisphereLight(0xfffaff, 0xffefff, 1.95))

  let yaw = 0
  const model = {
    object,
    onReady,
    // Supersample the fine hair and lace outlines on low-density screens.
    minPixelRatio: character === 'deepseek' ? undefined : 1.5,
    resize(aspect: number) {
      // Allow for the jump and the tip of the tail throughout a full turn.
      camera.top = Math.max(3.4, 3.9 / aspect)
      camera.bottom = -camera.top
      camera.right = camera.top * aspect
      camera.left = -camera.right
      camera.updateProjectionMatrix()
    },
    update(time: number, x: number, y: number) {
      // Sample the clip from the scene clock so a paused drag keeps its pose.
      const t = time % greeting.duration
      mixer.setTime(t)
      figure.rotation.set(0.035 + y * 0.035, yaw, 0)
      if (head) head.rotation.set(y * 0.045, x * 0.075, headTilt)
      // The upper half of the atlas contains blinks, the lower half winks.
      if (face) {
        const wink = Math.abs(t - 1.54) - 0.12
        const jump = Math.abs(t - 3.75) - 0.12
        const bow = Math.abs(t - 6.4) - 0.18
        const distance = Math.min(wink, jump, bow)
        const pose = MathUtils.clamp(3 - Math.floor(distance / 0.04), 0, 3)
        const row =
          Math.floor(pose / 2) + (pose > 0 && distance === wink ? 2 : 0)
        face.offset.set((pose % 2) / 2, row / 4)
      }
    },
    dispose() {
      mixer.stopAllAction()
      mixer.uncacheRoot(figure)
      outline.dispose()
      for (const mesh of meshes) {
        if (mesh instanceof SkinnedMesh) mesh.skeleton.dispose()
        mesh.geometry.dispose()
      }
      for (const material of materials) {
        material.map?.dispose()
        material.dispose()
      }
    },
  }
  if (signal.aborted) {
    model.dispose()
    return
  }
  const playback = playScene(canvas, model, camera)
  if (!playback) return
  return {
    ...playback,
    rotate(degrees: number) {
      yaw = MathUtils.degToRad(degrees)
      playback.draw()
    },
  }
}
