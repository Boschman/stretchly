class Scheduler {
  constructor (func, delay, reference = null) {
    this.timer = null
    this.delay = delay
    this.func = func
    this.reference = reference
    this.frozenAt = null
  }

  get timeLeft () {
    if (this.timer === null) return false
    return this.now + this.delay - (this.frozenAt ?? Date.now())
  }

  get isFrozen () {
    return this.frozenAt !== null
  }

  plan () {
    this.now = Date.now()
    this.timer = setTimeout(this.func, this.delay)
  }

  freeze () {
    if (this.timer === null || this.isFrozen) return
    clearTimeout(this.timer)
    this.frozenAt = Date.now()
  }

  unfreeze () {
    if (!this.isFrozen) return
    this.now += Date.now() - this.frozenAt
    this.frozenAt = null
    this.timer = setTimeout(this.func, this.timeLeft)
  }

  correct () {
    if (this.timer === null || this.isFrozen) return
    clearTimeout(this.timer)
    this.timer = setTimeout(this.func, this.timeLeft)
  }

  cancel () {
    clearTimeout(this.timer)
    this.timer = null
    this.frozenAt = null
    this.reference = null
    this.func = null
  }
}

export default Scheduler
