# ecloud

Một ổ đĩa trong Windows mà dữ liệu nằm trên Telegram của chính bạn, đã mã hoá trước khi gửi.

*A Windows drive backed by your own Telegram account, end-to-end encrypted. The interface is in Vietnamese.*

## Có gì

- **Ổ `E:` trong File Explorer.** Thấy đủ thư mục và đường dẫn, nhưng file không nằm sẵn trong máy. Mở file nào thì chỉ lấy phần cần đọc. Phần mềm khác, kể cả trợ lý AI chạy trên máy, đọc nó như một ổ bình thường.
- **Tạo, sửa, đổi tên, xoá** như trên ổ cứng. Đứt mạng hay tắt máy giữa chừng thì lần sau gửi tiếp.
- **Mã hoá đầu-cuối** bằng AES-256-GCM. Telegram không thấy nội dung lẫn tên file.
- **Không cần máy chủ hay tài khoản nào khác.** Sổ ghi tên file và thư mục nằm trên máy bạn, và được tự sao lưu lên Telegram, cũng đã mã hoá.
- Giấy phép [MIT](LICENSE).

## Cần biết trước khi dùng

- Đây là dự án cá nhân, không liên quan tới Telegram. Tài khoản Telegram bị khoá thì có thể mất cả kho, nên **thứ không thể mất hãy giữ thêm một bản ở nơi khác**.
- **Mất mã khôi phục và hỏng máy thì không ai mở lại được file.**
- Tốc độ phụ thuộc Telegram và đường mạng. Dự án code có hàng nghìn file nhỏ thì nên để trên ổ cứng.
- Mỗi lúc chỉ mở kho trên một máy.

## Cài đặt

Cần Windows 10/11, [Node.js 24](https://nodejs.org) trở lên và một tài khoản Telegram.

```
git clone https://github.com/huyhoang-ec/ecloud.git
```

Bấm đúp `create-shortcut.cmd` để có biểu tượng **ecloud** ngoài màn hình, rồi mở biểu tượng đó. Lần đầu nó sẽ hỏi lần lượt:

1. có cài hai phần mềm miễn phí [WinFsp](https://winfsp.dev) và [rclone](https://rclone.org) không;
2. `API_ID` và `API_HASH`, lấy ở [my.telegram.org](https://my.telegram.org), mục *API development tools*;
3. số điện thoại và mã đăng nhập Telegram.

Sau đó nó hiện **mã khôi phục**. Hãy cất mã ở nơi an toàn, ngoài máy này. Những lần sau không phải nhập gì nữa. Đóng cửa sổ ecloud là tắt ổ.

## Khi dùng

- File vừa chép vào chỉ chắc chắn đã lên kho khi cửa sổ báo `Đã lưu lên kho`.
- Muốn đổi chữ cái ổ đĩa, chỗ để vùng tạm hay dung lượng vùng tạm thì xem `.env.example`. Vùng tạm chứa bản **đã giải mã** của file vừa mở, nên đừng đặt ở nơi người khác đọc được.
- Thông tin đăng nhập và sổ nằm trong `%LOCALAPPDATA%\ecloud`. Muốn thôi dùng trên một máy thì xoá thư mục đó, rồi kết thúc phiên trong phần Thiết bị của Telegram.

**Đổi máy hoặc hỏng máy:** cài lại như trên. ecloud tự tìm kho trên Telegram và hỏi mã khôi phục.

**Xem lại mã khôi phục** trên máy đang dùng: `npm run code`

**Lỡ xoá hoặc ghi đè:** file biến mất khỏi ổ nhưng dữ liệu vẫn còn trên Telegram, không bị dọn tự động. Đóng ecloud rồi chạy:

```
npm run undelete            xem những thứ bị xoá gần nhất
npm run undelete -- 123     lấy lại thứ mang số 123
```

**Báo "Kho vừa được dùng trên máy khác":** nếu máy này không có thay đổi riêng thì chỉ cần mở lại. Nếu có, ecloud dừng để không mất file nào. Hãy đóng ecloud ở máy kia, chép các file mới của máy này ra ngoài, đổi tên `%LOCALAPPDATA%\ecloud\catalog.db` để giữ lại, mở ecloud để lấy sổ mới nhất, rồi chép các file đó vào lại. File chưa có bản nào ở ngoài thì vẫn nằm trên Telegram, và sổ vừa đổi tên biết chỗ của chúng.

## Dành cho người sửa code

```
npm ci
npm run check
npm test
npm run test:drive
```

`src/gate.ts` lo đăng nhập và khôi phục, `src/catalog.ts` là sổ (SQLite), `src/store.ts` lo cây thư mục cùng việc đọc ghi, `src/server.ts` là cổng WebDAV nội bộ, còn rclone và WinFsp hiện nó thành ổ đĩa. Bài thử dùng Telegram giả, không đụng tới kho của bạn. Riêng `test:drive` còn dựng một ổ `X:` thật trong khoảng một phút.

Những chữ `edrive` còn lại trong code là tên cũ của dự án. **Đừng đổi**: chìa mã hoá và phiên đăng nhập phụ thuộc vào chúng.
