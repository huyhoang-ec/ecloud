// Muốn đổi thì ghi vào file .env, xem .env.example.
import { join } from 'node:path'
import { HOME } from './secrets.ts'

const { ECLOUD_LETTER = 'E:', ECLOUD_CACHE_DIR = join(HOME, 'cache'), ECLOUD_CACHE_SIZE = '5G', ECLOUD_CACHE_AGE = '1h' } = process.env

if (!/^[D-Z]:$/i.test(ECLOUD_LETTER)) throw new Error('ECLOUD_LETTER phải là một chữ cái ổ đĩa, ví dụ E:')

export const letter = ECLOUD_LETTER
export const cacheDir = ECLOUD_CACHE_DIR
export const cacheSize = ECLOUD_CACHE_SIZE
export const cacheAge = ECLOUD_CACHE_AGE
export const catalogFile = join(HOME, 'catalog.db')
export const logFile = join(HOME, 'rclone.log')
