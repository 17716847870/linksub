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
  DoubleSide,
  Group,
  Mesh,
  PlaneGeometry,
  RingGeometry,
  ShaderMaterial,
} from 'three'

export function createBlackHole() {
  const object = new Group()
  const time = { value: 0 }
  const tilt = { value: 0.16 }

  // The shadow and the thin photon ring remain circular as the disk tilts.
  const horizon = new Mesh(
    new PlaneGeometry(6, 6),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `
      varying vec2 p;
      void main() {
        p = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
      fragmentShader: `
      varying vec2 p;
      void main() {
        float r = length(p);
        float d = abs(r-1.);
        vec3 tint = mix(vec3(.18,.42,1.),vec3(.59,.19,1.),smoothstep(-1.,1.,p.y+.4*p.x));
        float halo = exp(-d * (r < 1. ? 17. : 3.4));
        vec3 light = tint * halo + vec3(1.,.94,1.) * exp(-d*75.);
        float alpha = max(1.-smoothstep(.99,1.03,r),sqrt(halo));
        gl_FragColor = vec4(light,alpha);
      }
    `,
    })
  )
  horizon.renderOrder = 1
  object.add(horizon)

  const disk = new RingGeometry(1.2, 6, 240, 48)
  // Project the far half around the shadow. Its second, compressed image
  // passes below the horizon. The front half stays in the orbital plane.
  const images = [false, true].map((secondary) => {
    const material = new ShaderMaterial({
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      forceSinglePass: true,
      uniforms: { time, tilt, secondary: { value: secondary } },
      vertexShader: `
        uniform bool secondary;
        uniform float tilt;
        varying vec2 orbit;
        void main() {
          orbit = position.xy;
          float r = length(orbit);
          float s = orbit.y/r;
          float side = smoothstep(.0,.48,-s);
          vec3 disk = vec3(orbit.x,-orbit.y*sin(tilt),orbit.y*cos(tilt));
          float lensed = 1.04 + (r-1.2)*(secondary ? .2 : .29);
          vec2 arc = vec2(orbit.x/r,-s) * lensed;
          if (secondary) arc.y *= -1.;
          disk.xy = mix(disk.xy,arc,side);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(disk,1.);
        }
      `,
      fragmentShader: `
        uniform bool secondary;
        uniform float time;
        varying vec2 orbit;
        float hash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx)*.1031);
          p3 += dot(p3,p3.yzx+33.33);
          return fract((p3.x+p3.y)*p3.z);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f*f*(3.-2.*f);
          return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),
                     mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
        }
        void main() {
          float r = length(orbit);
          float side = orbit.y/r;
          if (secondary && side >= 0.) discard;
          float a = atan(orbit.y,orbit.x);
          float speed = 1.85/pow(r,1.5);
          float phase = a + time*speed - 2.7*log(r);
          vec2 flow = vec2(cos(phase),sin(phase));
          float swirl = r+.042*sin(a*3.+time*1.8-r*3.)+.03*cos(a*5.+time*1.4-r*2.);
          float fibers = noise(vec2(swirl*43.,flow.x*3.+flow.y*2.));
          float fine = noise(vec2(r*142.,flow.y*8.));
          float flares = pow(max(0.,cos(phase*4.+sin(r*7.))),8.);
          float inner = exp(-(r-1.2)*1.23);
          float power = (.24 + .79*fibers + .35*fine + .43*flares)
                        * (.37 + inner) * 1.44;
          vec3 cyan = vec3(.08,.68,1.);
          vec3 purple = vec3(.64,.26,1.);
          vec3 tint = mix(cyan,purple,smoothstep(-1.,.82,orbit.x/r-side*.42));
          vec3 color = tint*power + vec3(1.,.89,.95)*max(0.,power-1.1);
          float alpha = smoothstep(1.2,1.32,r)*(1.-smoothstep(1.85,5.35,r));
          alpha *= mix(1.,.46,smoothstep(1.8,4.8,r)*smoothstep(0.,.45,-side));
          if (secondary) alpha *= smoothstep(0.,.65,-side)*.76;
          gl_FragColor = vec4(color,alpha);
        }
      `,
    })
    const mesh = new Mesh(disk, material)
    mesh.renderOrder = secondary ? 2 : 3
    object.add(mesh)
    return material
  })
  return {
    object,
    update(seconds: number, x: number, y: number) {
      time.value = seconds
      tilt.value = 0.166 + Math.sin(seconds * 0.63) * 0.058 + y * 0.075
      object.rotation.z = 0.31 + Math.sin(seconds * 0.38) * 0.065 + x * 0.12
      object.position.set(x * 0.12, -y * 0.08, 0)
    },
    dispose() {
      disk.dispose()
      for (const material of images) material.dispose()
      horizon.geometry.dispose()
      horizon.material.dispose()
    },
  }
}
