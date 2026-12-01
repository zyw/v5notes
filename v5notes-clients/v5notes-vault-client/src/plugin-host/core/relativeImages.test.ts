/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi } from 'vitest'
import { RelativeImageRewriter } from './relativeImages'

describe('RelativeImageRewriter', () => {
  it('exposes cached URLs synchronously without calling resolve again', async () => {
    const container = document.createElement('div')
    document.body.append(container)

    const resolve = vi.fn(async (rel: string) => `asset://vault/${rel}`)
    const rewriter = new RelativeImageRewriter(container, { resolve })

    const firstImg = document.createElement('img')
    firstImg.setAttribute('src', 'attachments/photo.png')
    container.append(firstImg)

    // Wait for initial async resolve + MutationObserver microtask
    await vi.waitFor(() => {
      expect(firstImg.getAttribute('src')).toBe('asset://vault/attachments/photo.png')
    })
    expect(resolve).toHaveBeenCalledTimes(1)

    expect(rewriter.resolveAssetUrl('attachments/photo.png')).toBe('asset://vault/attachments/photo.png')
    expect(rewriter.resolveAssetUrl('attachments/not-resolved.png')).toBeUndefined()
    expect(rewriter.resolveAssetUrl('https://example.com/photo.png')).toBeUndefined()
    expect(resolve).toHaveBeenCalledTimes(1)

    rewriter.destroy()
    container.remove()
  })

  it('scans source elements nested under inserted video and audio elements', async () => {
    const container = document.createElement('div')
    document.body.append(container)

    const resolve = vi.fn(async (rel: string) => `asset://vault/${rel}`)
    const rewriter = new RelativeImageRewriter(container, { resolve })

    const video = document.createElement('video')
    const videoLoad = vi.spyOn(video, 'load').mockImplementation(() => {})
    const videoSource = document.createElement('source')
    videoSource.setAttribute('src', 'attachments/clip.mp4')
    video.append(videoSource)

    const audio = document.createElement('audio')
    const audioLoad = vi.spyOn(audio, 'load').mockImplementation(() => {})
    const audioSource = document.createElement('source')
    audioSource.setAttribute('src', 'attachments/interview.mp3')
    audio.append(audioSource)

    container.append(video, audio)
    await vi.waitFor(() => {
      expect(videoSource.getAttribute('src')).toBe('asset://vault/attachments/clip.mp4')
      expect(audioSource.getAttribute('src')).toBe('asset://vault/attachments/interview.mp3')
    })
    expect(videoLoad).toHaveBeenCalled()
    expect(audioLoad).toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledTimes(2)

    rewriter.destroy()
    container.remove()
  })

  it('deduplicates concurrent resolution and writes the URL back to connected media', async () => {
    const container = document.createElement('div')
    document.body.append(container)

    let resolveFn!: (url: string) => void
    const resolve = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolveFn = r
        }),
    )
    const rewriter = new RelativeImageRewriter(container, { resolve })

    const firstImg = document.createElement('img')
    firstImg.setAttribute('src', 'attachments/pending.png')
    const secondImg = document.createElement('img')
    secondImg.setAttribute('src', 'attachments/pending.png')
    container.append(firstImg, secondImg)

    await vi.waitFor(() => {
      expect(resolve).toHaveBeenCalledTimes(1)
    })

    resolveFn('asset://vault/attachments/pending.png')
    await vi.waitFor(() => {
      expect(firstImg.getAttribute('src')).toBe('asset://vault/attachments/pending.png')
      expect(secondImg.getAttribute('src')).toBe('asset://vault/attachments/pending.png')
    })
    expect(resolve).toHaveBeenCalledTimes(1)

    rewriter.destroy()
    container.remove()
  })
})
