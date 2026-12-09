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
export const STUDIO_MAX_PROMPT_LENGTH = 12000
export const STUDIO_MAX_REFERENCE_IMAGES = 9
export const STUDIO_MAX_UPLOAD_MB = 20
export const STUDIO_GALLERY_IMAGE_DND_MIME =
  'application/x-studio-gallery-image'
export const STUDIO_RETENTION_DAYS = 7
export const STUDIO_RETENTION_SECONDS = STUDIO_RETENTION_DAYS * 24 * 3600

export const DEFAULT_VIDEO_DURATIONS = [4, 5, 6, 8, 10]
export const DEFAULT_VIDEO_RATIOS = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
]
export const DEFAULT_VIDEO_RESOLUTIONS = ['480p', '720p', '1080p']

export const DEFAULT_IMAGE_SIZES = [
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '1792x1024',
  '1024x1792',
]
export const DEFAULT_IMAGE_QUALITIES = ['auto', 'standard', 'hd']
export const DEFAULT_IMAGE_COUNTS = [1, 2, 4]

export type StudioPromptInspiration = {
  titleKey: string
  promptKey: string
}

export const VIDEO_INSPIRATIONS: StudioPromptInspiration[] = [
  {
    titleKey: 'Ink Cloud Sea · White Cranes',
    promptKey:
      'Chinese ink wash painting come alive, a flock of white cranes gliding gracefully across a vast sea of drifting mist and mountain peaks at dawn, cinematic slow aerial camera push, soft golden light breaking through clouds',
  },
  {
    titleKey: 'Sakura Train · Twilight Coast',
    promptKey:
      'A vintage coastal tram gliding past blooming cherry blossom trees along a shimmering twilight ocean, warm amber sunbeams reflecting on gentle waves, drifting pink petals in slow motion, anime film cinematography',
  },
  {
    titleKey: 'Cyberpunk Rain · Neon Alley',
    promptKey:
      'Steady handheld tracking shot through a rain-drenched neon alley at midnight, glowing holographic street signs reflected in wet cobblestones, steam rising from street vents, ultra detailed cinematic lighting',
  },
]

export const IMAGE_INSPIRATIONS: StudioPromptInspiration[] = [
  {
    titleKey: 'Glass Greenhouse · Morning Dew',
    promptKey:
      'Sunlit Victorian glass conservatory filled with rare botanicals and dewy ferns, delicate shafts of golden morning light filtering through mist, architectural editorial photography, shallow depth of field',
  },
  {
    titleKey: 'Minimalist Ceramic · Studio Light',
    promptKey:
      'Sculptural handmade matte porcelain vase resting on travertine stone, crisp softbox studio lighting casting gentle geometric shadows, clean neutral palette, high-end product photography',
  },
  {
    titleKey: 'Celestial Observatory · Starlight',
    promptKey:
      'Ancient brass astrolabe and glowing star charts inside a domed mountain observatory open to the Milky Way, warm candlelight contrasting with deep indigo night sky, finely detailed concept art',
  },
]
