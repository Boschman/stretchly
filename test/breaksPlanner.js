import { vi, expect } from 'vitest'
import 'chai/register-should'
import { join } from 'path'
import BreaksPlanner from '../app/breaksPlanner'
import NaturalBreaksManager from '../app/utils/naturalBreaksManager'
import VideoManager from '../app/utils/videoManager'
import Store from 'electron-store'
import defaultSettings from '../app/utils/defaultSettings'
import { rm } from 'node:fs/promises'

describe('breaksPlanner', function () {
  const interval = 1000
  const videoCheckInterval = 100
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  let settings = null
  let breaksPlanner = null
  let idleTime = 0
  let isVideoPlaying = false
  let emitted = []

  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    vi.spyOn(NaturalBreaksManager.prototype, 'idleTime', 'get').mockImplementation(() => idleTime)
    vi.spyOn(VideoManager.prototype, '_isVideoPlaying').mockImplementation(async () => isVideoPlaying)
    idleTime = 0
    isVideoPlaying = false
    settings = new Store({
      cwd: join(__dirname),
      name: 'test-settings-breaksPlanner',
      defaults: defaultSettings
    })
    settings.set({
      miniBreakInterval: interval,
      longBreakInterval: 1,
      miniBreakNotification: false,
      longBreakNotification: false,
      monitorDnd: false,
      breakIdleThreshold: 60000,
      videoCheckInterval
    })
    breaksPlanner = new BreaksPlanner(settings)
    emitted = []
    for (const eventName of ['startMiniBreak', 'startMiniBreakNotification', 'startLongBreak', 'updateToolTip']) {
      breaksPlanner.on(eventName, () => emitted.push(eventName))
    }
  })

  it('starts a due break when not idle', () => {
    idleTime = 0
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(interval)
    emitted.should.deep.equal(['startMiniBreak'])
  })

  it('holds a due break while idle beyond the threshold', () => {
    idleTime = 120000
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(interval * 3)
    emitted.should.not.include('startMiniBreak')
    breaksPlanner.scheduler.reference.should.equal('holdBreak')
  })

  it('holds the notification of a due break while idle beyond the threshold', () => {
    settings.set({ miniBreakNotification: true, miniBreakNotificationInterval: 500 })
    idleTime = 120000
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(interval)
    emitted.should.not.include('startMiniBreakNotification')
  })

  it('postpones a held break once active again, without using up a postpone', () => {
    idleTime = 120000
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(interval)
    idleTime = 0
    vi.advanceTimersByTime(settings.get('naturalBreaksCheckInterval'))
    breaksPlanner.scheduler.reference.should.equal('startMiniBreak')
    breaksPlanner.postponesNumber.should.equal(0)
    emitted.should.not.include('startMiniBreak')
    vi.advanceTimersByTime(settings.get('miniBreakPostponeTime'))
    emitted.should.include('startMiniBreak')
  })

  it('pauses breaks while a video is playing', async () => {
    isVideoPlaying = true
    breaksPlanner.nextBreak()
    await vi.advanceTimersByTimeAsync(interval * 3)
    emitted.should.not.include('startMiniBreak')
    breaksPlanner.isPausedForVideo.should.equal(true)
  })

  it('starts the break timer fresh once the video stops', async () => {
    breaksPlanner.nextBreak()
    await vi.advanceTimersByTimeAsync(interval * 0.8)
    isVideoPlaying = true
    await vi.advanceTimersByTimeAsync(videoCheckInterval)
    isVideoPlaying = false
    await vi.advanceTimersByTimeAsync(videoCheckInterval)
    await vi.advanceTimersByTimeAsync(interval * 0.5)
    emitted.should.not.include('startMiniBreak')
    await vi.advanceTimersByTimeAsync(interval * 0.5)
    emitted.should.include('startMiniBreak')
  })

  it('keeps breaks paused when the user is active again during a video', async () => {
    isVideoPlaying = true
    breaksPlanner.nextBreak()
    await vi.advanceTimersByTimeAsync(videoCheckInterval)
    breaksPlanner.naturalBreaksManager.emit('naturalBreakFinished')
    breaksPlanner.isPausedForVideo.should.equal(true)
  })

  it('knows when the long break starts after the mini breaks before it', () => {
    settings.set({ longBreakInterval: 2, miniBreakDuration: 200 })
    breaksPlanner.on('startMiniBreak', () => breaksPlanner.emit('miniBreakStarted'))
    breaksPlanner.on('finishMiniBreak', () => breaksPlanner.nextBreak())
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(breaksPlanner.timeToNextLongBreak - 1)
    emitted.should.not.include('startLongBreak')
    vi.advanceTimersByTime(1)
    emitted.should.include('startLongBreak')
  })

  it('knows when the next long break starts, including its notification', () => {
    settings.set({ miniBreak: false, longBreakNotification: true, longBreakNotificationInterval: 300 })
    breaksPlanner.on('startLongBreakNotification', () => breaksPlanner.nextBreakAfterNotification())
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(breaksPlanner.timeToNextLongBreak - 1)
    emitted.should.not.include('startLongBreak')
    vi.advanceTimersByTime(1)
    emitted.should.include('startLongBreak')
  })

  it('has no time to the long break when long breaks are off', () => {
    settings.set({ longBreak: false })
    breaksPlanner.nextBreak()
    expect(breaksPlanner.timeToNextLongBreak).toBeNull()
  })

  it('stops counting toward the next break while away longer than the grace period', () => {
    const checkInterval = settings.get('naturalBreaksCheckInterval')
    settings.set({ miniBreakInterval: 10000, breakIdleThreshold: 0 })
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(4000)
    idleTime = 120000
    vi.advanceTimersByTime(20000)
    emitted.should.not.include('startMiniBreak')
    breaksPlanner.scheduler.isFrozen.should.equal(true)
    breaksPlanner.timeToNextBreak.should.equal(10000 - 4000 - checkInterval)
    idleTime = 0
    vi.advanceTimersByTime(checkInterval)
    vi.advanceTimersByTime(10000 - 4000 - checkInterval - 1)
    emitted.should.not.include('startMiniBreak')
    vi.advanceTimersByTime(1)
    emitted.should.include('startMiniBreak')
  })

  it('keeps counting while idle within the grace period', () => {
    settings.set({ miniBreakInterval: 10000, breakIdleThreshold: 0 })
    idleTime = 30000
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(10000)
    emitted.should.include('startMiniBreak')
  })

  it('counts all time when the grace period is 0', () => {
    settings.set({ miniBreakInterval: 10000, breakIdleThreshold: 0, activeTimeGracePeriod: 0 })
    idleTime = 120000
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(10000)
    emitted.should.include('startMiniBreak')
  })

  it('counts on again when idle monitoring is turned off while away', () => {
    settings.set({ miniBreakInterval: 10000, breakIdleThreshold: 0 })
    idleTime = 120000
    breaksPlanner.nextBreak()
    vi.advanceTimersByTime(4000)
    breaksPlanner.naturalBreaks(false)
    vi.advanceTimersByTime(10000)
    emitted.should.include('startMiniBreak')
  })

  afterEach(async () => {
    breaksPlanner.pause(1)
    breaksPlanner = null
    Object.defineProperty(process, 'platform', platform)
    vi.restoreAllMocks()
    vi.useRealTimers()
    await rm(join(__dirname, '/test-settings-breaksPlanner.json'), { force: true })
    settings = null
  })
})
