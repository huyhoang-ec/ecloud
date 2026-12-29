// Show the recovery code of the store on this PC again:  npm run code
import { secrets } from './secrets.ts'
import { toCode } from './vault.ts'

const master = await secrets.getItem('master')
console.log(master ? 'RECOVERY CODE:  ' + toCode(Buffer.from(master, 'base64')) : 'There is no store on this PC yet.')
