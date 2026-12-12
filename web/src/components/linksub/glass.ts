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
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
  Vector3,
} from 'three'

function infinityCurve(t: number) {
  return new Vector3(
    2.15 * Math.sin(t),
    1.03 * Math.sin(2 * t),
    0.78 * Math.cos(t) + 0.38 * Math.sin(2 * t)
  )
}

function rounded(value: number) {
  return Math.sign(value) * Math.abs(value) ** 0.64
}

// Sweep a rounded rectangular section along a closed curve. The two
// crossings are at different depths, so the near edge occludes the far one.
function glassGeometry() {
  const positions: number[] = []
  const indices: number[] = []
  const segments = 240
  const sides = 48
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments
    const center = infinityCurve(t)
    const tangent = infinityCurve(t + 0.001)
      .sub(infinityCurve(t - 0.001))
      .normalize()
    const width = new Vector3(0, 0, 1)
      .cross(tangent)
      .normalize()
      .applyAxisAngle(
        tangent,
        0.7 * Math.sin(2 * t - 0.75) + 0.34 * Math.cos(t)
      )
    const depth = tangent.clone().cross(width)
    for (let j = 0; j < sides; j++) {
      const angle = (2 * Math.PI * j) / sides
      const vertex = center
        .clone()
        .addScaledVector(width, 0.53 * rounded(Math.cos(angle)))
        .addScaledVector(depth, 0.295 * rounded(Math.sin(angle)))
      positions.push(vertex.x, vertex.y, vertex.z)
      const row = i * sides
      const nextRow = ((i + 1) % segments) * sides
      const next = (j + 1) % sides
      indices.push(
        row + j,
        row + next,
        nextRow + j,
        nextRow + j,
        row + next,
        nextRow + next
      )
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry.rotateY(-0.28).rotateX(0.12).rotateZ(0.33).center()
}

export function createGlass(dark: boolean) {
  const material = new ShaderMaterial({
    uniforms: {
      night: { value: dark ? 1 : 0 },
      time: { value: 0 },
    },
    vertexShader: `
      varying vec3 surface;
      varying vec3 eye;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.);
        eye = -p.xyz;
        surface = normalMatrix * normal;
        gl_Position = projectionMatrix * p;
      }
    `,
    fragmentShader: `
      uniform float night, time;
      varying vec3 surface, eye;

      float band(float x) { return exp(-x*x); }

      // Studio lights sampled along the reflected and refracted rays.
      vec3 studio(vec3 dir) {
        float h = dot(dir, vec3(.26, 1., -.16)) + .14 * sin(.63*time);
        float x = dot(dir, vec3(1., -.18, .26));
        float light = 2.5*band((h-.62)*9.) + 3.*band((h+.62)*29.)
          + 4.*band((x-.67)*48.) + 2.5*band((h-.27)*62.) + 3.*band((x+.82)*19.);
        float shade = (1.-.96*band((h+.27)*7.)) * (1.-.9*band((x-.77)*13.))
          * (1.-.79*band((x+.72)*13.)) * (1.-.8*band((h-.46)*22.));
        vec3 sky = mix(vec3(.46,.53,.74), vec3(.018,.037,.09), night);
        vec3 blue = vec3(.04,.17,.83) * (band((h+.14)*6.)+.7*band((x+.27)*8.));
        vec3 mint = vec3(.04,.96,.6)*band((x+.52)*4.)*band((h+.38)*4.);
        vec3 lilac = vec3(.7,.14,.69)*band((x-.52)*4.)*band((h-.16)*3.);
        return sky*shade + .76*light + blue + .66*mint + lilac;
      }

      void main() {
        vec3 n = normalize(surface);
        vec3 view = normalize(eye);
        float incidence = clamp(dot(n, view), 0., 1.);
        float fresnel = .085 + .915*pow(1.-incidence, 4.);
        vec3 specular = studio(reflect(-view,n));
        vec3 ray = refract(-view,n,1./1.46);
        vec3 transmitted = studio(ray + vec3(0.,0.,.23));
        transmitted = mix(transmitted, studio(reflect(ray,n)), .27);
        float thickness = 1.35 - incidence*.72;
        vec3 absorption = exp(-vec3(.93,.46,.09)*thickness);
        vec3 color = mix(transmitted*absorption, specular, fresnel);
        color += .09*specular + vec3(.006,.018,.05)*thickness;
        color += vec3(.86,.96,1.) * band((incidence-.16)*18.);
        color *= clamp(.88 + (11. - eye.z)*.22, .52, 1.1);
        color = color / (1. + .32*color);
        gl_FragColor = vec4(color,1.);
        #include <colorspace_fragment>
      }
    `,
  })
  const object = new Mesh(glassGeometry(), material)
  return {
    object,
    update(time: number, x: number, y: number) {
      material.uniforms.time.value = time
      object.rotation.set(
        Math.sin(time * 0.72) * 0.28 + y * 0.29,
        Math.sin(time * 0.54) * 0.48 + x * 0.42,
        Math.sin(time * 0.42) * 0.11,
        'YXZ'
      )
      object.position.y = Math.sin(time * 0.9) * 0.07
    },
    dispose() {
      object.geometry.dispose()
      material.dispose()
    },
  }
}
