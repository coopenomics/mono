/**
 * Выключение приложения (487-42) и находка О7 (487-56): молчаливое
 * проглатывание отказа docker оставляло контейнер работающим при отметке
 * «выключено». Нет контейнера — выключать нечего; недоступный docker — сбой.
 */
jest.mock('child_process', () => ({ execFile: jest.fn() }))

import { execFile } from 'child_process'
import { ShellDockerRunner } from './docker-runner.impl'

const execFileMock = execFile as unknown as jest.Mock

function failWith(message: string): void {
  execFileMock.mockImplementation(
    (_cmd: string, _args: string[], _opts: unknown, cb: (err: Error | null, stdout: string, stderr: string) => void) => {
      cb(new Error(message), '', '')
    },
  )
}

describe('ShellDockerRunner.stopContainer', () => {
  afterEach(() => execFileMock.mockReset())

  it('happy: контейнера нет — выключение считается выполненным', async () => {
    failWith('docker stop failed: Error response from daemon: No such container: ext-a')
    await expect(new ShellDockerRunner().stopContainer('ext-a')).resolves.toBeUndefined()
  })

  it('break: недоступный docker — отказ, а не молчаливый успех', async () => {
    failWith('docker stop failed: Cannot connect to the Docker daemon at unix:///var/run/docker.sock')
    await expect(new ShellDockerRunner().stopContainer('ext-a')).rejects.toThrow(/Cannot connect/)
  })
})
