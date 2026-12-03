// AudioWorklet: plays one VST3 instrument that runs in the plugin host process, on the page's own audio clock.
// The page posts notes here with the frame they belong to; this processor asks the host for audio a fixed `lead`
// ahead of the playhead, block by block, and plays each block on the exact frames it was rendered for. A note sent
// before its block is requested lands on its sample; a live note lands at most `lead` frames late. A block that
// arrives after its time is dropped: that stretch is silent rather than late.
class PluginStream extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.block = options.processorOptions?.block ?? 256
    this.lead = Math.max(this.block * 2, options.processorOptions?.lead ?? 2048)
    this.link = null
    this.requested = -1
    /** Received blocks, oldest first: { frame, left, right }. */
    this.blocks = []
    this.closed = false
    /** Notes sent while the plugin is still loading, delivered once it is linked. */
    this.queue = []
    this.port.onmessage = (event) => {
      const message = event.data
      if (message.t === 'link') {
        this.link = event.ports[0]
        this.link.onmessage = (reply) => this.receive(reply.data)
        for (const queued of this.queue.splice(0)) this.link.postMessage(queued)
      } else if (message.t === 'close') {
        this.closed = true
        this.link?.close()
        this.link = null
      } else if (this.link) this.link.postMessage(message)
      else if (this.queue.length < 512) this.queue.push(message)
    }
  }

  receive(block) {
    if (!block || typeof block.frame !== 'number' || !block.left) return
    this.blocks.push(block)
    if (this.blocks.length > 1 && this.blocks[this.blocks.length - 2].frame > block.frame) this.blocks.sort((a, b) => a.frame - b.frame)
  }

  process(_inputs, outputs) {
    if (this.closed) return false
    const [left, right] = outputs[0]
    const size = left.length
    const now = currentFrame
    if (this.link) {
      // After a stall or at the start, ask from the playhead on: older audio could no longer be played.
      if (this.requested < now) this.requested = now
      while (this.requested < now + this.lead) {
        this.link.postMessage({ t: 'render', frame: this.requested, frames: this.block })
        this.requested += this.block
      }
    }
    while (this.blocks.length && this.blocks[0].frame + this.blocks[0].left.length <= now) this.blocks.shift()
    left.fill(0)
    right?.fill(0)
    for (const block of this.blocks) {
      const from = Math.max(now, block.frame)
      const to = Math.min(now + size, block.frame + block.left.length)
      if (from >= now + size) break
      for (let frame = from; frame < to; frame++) {
        left[frame - now] = block.left[frame - block.frame]
        if (right) right[frame - now] = block.right[frame - block.frame]
      }
    }
    return true
  }
}

registerProcessor('compas-plugin-stream', PluginStream)
