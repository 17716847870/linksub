import { afterEach, describe, expect, test, vi } from 'vitest'

import { submitStudioImageGeneration } from '../api'

describe('submitStudioImageGeneration', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('routes Gemini image models to generateContent, skips thought parts, and maps size', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    thought: true,
                    inlineData: { mimeType: 'image/png', data: 'draft-b64' },
                  },
                  {
                    thought: true,
                    text: 'thinking...',
                  },
                  {
                    text: 'final caption',
                  },
                  {
                    inlineData: { mimeType: 'image/jpeg', data: 'final-b64' },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    const assets = await submitStudioImageGeneration({
      apiKey: 'test-token',
      model: 'gemini-3-pro-image-preview',
      prompt: 'after work sunset',
      size: '1792x1024',
      quality: 'auto',
      count: 1,
      references: [],
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(
      '/v1beta/models/gemini-3-pro-image-preview:generateContent'
    )
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: 'Bearer sk-test-token',
    })
    expect(JSON.parse(String(init.body))).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'after work sunset' }] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: '16:9' },
      },
    })
    expect(assets).toEqual([
      {
        kind: 'image',
        mime_type: 'image/jpeg',
        b64_json: 'final-b64',
        revised_prompt: 'final caption',
      },
    ])
  })

  test('sends reference inlineData, maps hd quality to 2K, and keeps partial count successes', async () => {
    const refFile = new File([new Uint8Array([1, 2, 3])], 'ref.png', {
      type: 'image/png',
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inline_data: {
                        mime_type: 'image/png',
                        data: 'img-one',
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: 'temporary error' } }),
          { status: 500 }
        )
      )
    vi.stubGlobal('fetch', fetchMock)

    const assets = await submitStudioImageGeneration({
      apiKey: 'sk-abc',
      model: 'gemini-nano-banana-3',
      prompt: 'edit style',
      size: '1024x1536',
      quality: 'hd',
      count: 2,
      references: [
        {
          id: 'r1',
          slot: 'image',
          name: 'data.webp',
          mimeType: 'image/webp',
          previewUrl: 'blob:1',
          dataUrl: 'data:image/webp;base64,QUJD',
        },
        {
          id: 'r2',
          slot: 'image',
          name: 'ref.png',
          mimeType: 'image/png',
          previewUrl: 'blob:2',
          file: refFile,
        },
      ],
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
    expect(body).toEqual({
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'edit style' },
            { inlineData: { mimeType: 'image/webp', data: 'QUJD' } },
            { inlineData: { mimeType: 'image/png', data: 'AQID' } },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: '2:3', imageSize: '2K' },
      },
    })
    expect(assets).toEqual([
      { kind: 'image', mime_type: 'image/png', b64_json: 'img-one' },
    ])
  })

  test('parses Gemini fileData/file_data image URLs returned by upstream', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    fileData: {
                      mimeType: 'image/jpeg',
                      fileUri: 'https://img.example.com/out/1.jpg',
                    },
                  },
                  {
                    file_data: {
                      mime_type: 'image/png',
                      file_uri: 'https://img.example.com/out/2.png',
                    },
                  },
                  {
                    fileData: {
                      mimeType: 'image/png',
                      fileUri: 'javascript:alert(1)',
                    },
                  },
                ],
              },
              finishReason: 'STOP',
            },
          ],
        }),
        { status: 200 }
      )
    )
    vi.stubGlobal('fetch', fetchMock)

    const assets = await submitStudioImageGeneration({
      apiKey: 'sk-abc',
      model: 'gemini-3-pro-image-preview',
      prompt: 'sunset',
      size: '1024x1024',
      quality: 'auto',
      count: 1,
      references: [],
    })

    expect(assets).toEqual([
      {
        kind: 'image',
        mime_type: 'image/jpeg',
        url: 'https://img.example.com/out/1.jpg',
      },
      {
        kind: 'image',
        mime_type: 'image/png',
        url: 'https://img.example.com/out/2.png',
      },
    ])
  })

  test('keeps OpenAI images/generations endpoint for non-Gemini models', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ b64_json: 'openai-b64' }] }), {
        status: 200,
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const assets = await submitStudioImageGeneration({
      apiKey: 'sk-abc',
      model: '[无审核]nai-diffusion-4-5-curated',
      prompt: 'test',
      size: '1024x1024',
      quality: 'auto',
      count: 1,
      references: [],
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/v1/images/generations')
    expect(assets).toEqual([
      {
        kind: 'image',
        b64_json: 'openai-b64',
        url: undefined,
        revised_prompt: undefined,
      },
    ])
  })
})
