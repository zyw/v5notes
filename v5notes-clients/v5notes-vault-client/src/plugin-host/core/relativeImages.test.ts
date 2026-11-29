/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi } from 'vitest'
import { RelativeImageRewriter } from './relativeImages'

describe('RelativeImageRewriter', () => {
  it('caches resolved URLs and rewrites subsequent images synchronously without calling resolve again', async () => {
    const container = document.createElement('div')
    document.body.append(container)

    const resolve = vi.fn(async (rel: string) => `asset://vault/${rel}`)
    const onResolved = vi.fn()
    const rewriter = new RelativeImageRewriter(container, { resolve, onResolved })

    const firstImg = document.createElement('img')
    firstImg.setAttribute('src', 'attachments/photo.png')
    container.append(firstImg)

    // Wait for initial async resolve + MutationObserver microtask
    await vi.waitFor(() => {
      expect(firstImg.getAttribute('src')).toBe('asset://vault/attachments/photo.png')
    })
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(onResolved).toHaveBeenCalledTimes(1)

    const secondImg = document.createElement('img')
    secondImg.setAttribute('src', 'attachments/photo.png')
    rewriter.handle(secondImg)

    // Synchronously rewritten from cache without extra resolve IPC
    expect(secondImg.getAttribute('src')).toBe('asset://vault/attachments/photo.png')
    expect(resolve).toHaveBeenCalledTimes(1)

    rewriter.destroy()
    container.remove()
  })

  it('rewriteIn rewrites cached img and source elements inside a DocumentFragment before insertion', async () => {
    const container = document.createElement('div')
    document.body.append(container)

    const resolve = vi.fn(async (rel: string) => `asset://vault/${rel}`)
    const rewriter = new RelativeImageRewriter(container, { resolve })

    const seedImg = document.createElement('img')
    seedImg.setAttribute('src', 'attachments/shot.png')
    const seedVideo = document.createElement('video')
    const seedSource = document.createElement('source')
    seedSource.setAttribute('src', 'attachments/clip.mp4')
    seedVideo.append(seedSource)
    container.append(seedImg, seedVideo)

    await vi.waitFor(() => {
      expect(seedImg.getAttribute('src')).toBe('asset://vault/attachments/shot.png')
      expect(seedSource.getAttribute('src')).toBe('asset://vault/attachments/clip.mp4')
    })

    const fragment = document.createDocumentFragment()
    const nextImg = document.createElement('img')
    nextImg.setAttribute('src', 'attachments/shot.png')
    const nextVideo = document.createElement('video')
    const loadSpy = vi.spyOn(nextVideo, 'load').mockImplementation(() => {})
    const nextSource = document.createElement('source')
    nextSource.setAttribute('src', 'attachments/clip.mp4')
    nextVideo.append(nextSource)
    fragment.append(nextImg, nextVideo)

    rewriter.rewriteIn(fragment)

    expect(nextImg.getAttribute('src')).toBe('asset://vault/attachments/shot.png')
    expect(nextSource.getAttribute('src')).toBe('asset://vault/attachments/clip.mp4')
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledTimes(2)

    rewriter.destroy()
    container.remove()
  })

  it('invokes onResolved only when async resolution updates a connected node', async () => {
    const container = document.createElement('div')
    document.body.append(container)

    let resolveFn!: (url: string) => void
    const resolve = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolveFn = r
        }),
    )
    const onResolved = vi.fn()
    const rewriter = new RelativeImageRewriter(container, { resolve, onResolved })

    const img = document.createElement('img')
    img.setAttribute('src', 'attachments/pending.png')
    container.append(img)

    await vi.waitFor(() => {
      expect(resolve).toHaveBeenCalledTimes(1)
    })

    // Disconnect before resolving: should not call onResolved
    img.remove()
    resolveFn('asset://vault/attachments/pending.png')
    await Promise.resolve()
    await Promise.resolve()

    expect(onResolved).not.toHaveBeenCalled()

    rewriter.destroy()
    container.remove()
  })
})
