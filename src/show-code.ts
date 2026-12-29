// Xem lại mã khôi phục của kho trên máy này:  npm run code
import { secrets } from './secrets.ts'
import { toCode } from './vault.ts'

const master = await secrets.getItem('master')
console.log(master ? 'MÃ KHÔI PHỤC:  ' + toCode(Buffer.from(master, 'base64')) : 'Máy này chưa có kho nào.')
