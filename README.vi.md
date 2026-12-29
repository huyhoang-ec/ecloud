# ecloud

[English](README.md) | **Tiếng Việt**

Một ổ đĩa trong Windows mà dữ liệu nằm trên Telegram của chính bạn, đã mã hoá trước khi gửi.

## Có gì

- **Một ổ đĩa trong File Explorer.** Thấy đủ thư mục và đường dẫn, nhưng file không nằm sẵn trong máy. Mở file nào thì chỉ lấy phần cần đọc. Phần mềm khác, kể cả trợ lý AI chạy trên máy, đọc nó như một ổ bình thường.
- **Tạo, sửa, đổi tên, xoá** như trên ổ cứng. Đứt mạng hay tắt máy giữa chừng thì lần sau gửi tiếp.
- **Mã hoá đầu-cuối** bằng AES-256-GCM. Telegram không thấy nội dung lẫn tên file.
- **Không cần máy chủ hay tài khoản nào khác.** Sổ ghi tên file và thư mục nằm trên máy bạn, và được tự sao lưu lên Telegram, cũng đã mã hoá.
- Giấy phép [MIT](LICENSE).

## Cần biết trước khi dùng

- Đây là dự án cá nhân, không liên quan tới Telegram. Tài khoản Telegram bị khoá thì có thể mất cả kho, hãy xem [Giữ kho an toàn](#giữ-kho-an-toàn).
- **Mất mã khôi phục và hỏng máy thì không ai mở lại được file.**
- Tốc độ phụ thuộc Telegram và đường mạng. Dự án code có hàng nghìn file nhỏ thì nên để trên ổ cứng.
- Mỗi lúc chỉ mở kho trên một máy.

## Cài đặt

Cần Windows 10/11 và một tài khoản Telegram. Những thứ khác ecloud tự hỏi rồi cài.

1. Tải mã nguồn: bấm **Code → Download ZIP** rồi giải nén, hoặc `git clone https://github.com/huyhoang-ec/ecloud.git`. Đặt thư mục ở chỗ cố định.
2. Bấm đúp **`ecloud.cmd`**.

Lần đầu, hãy chọn tiếng Anh hoặc tiếng Việt, rồi cửa sổ ecloud đi cùng bạn qua từng bước:

1. Cài [Node.js](https://nodejs.org), [WinFsp](https://winfsp.dev) và [rclone](https://rclone.org) nếu máy chưa có. Cả ba đều miễn phí.
2. Tạo `API_ID` và `API_HASH`. ecloud tự mở trang [my.telegram.org](https://my.telegram.org) và chỉ cách làm. Telegram yêu cầu mỗi người dùng cặp của riêng mình, nên bước này không bỏ qua được.
3. Đăng nhập Telegram bằng số điện thoại và mã xác nhận.
4. Cất **mã khôi phục**, rồi gõ lại 4 ký tự cuối để xác nhận.

Xong là ổ đĩa hiện ra, và ngoài màn hình có biểu tượng **ecloud**. Những lần sau chỉ cần mở biểu tượng đó, không phải nhập gì nữa. Đóng cửa sổ ecloud là tắt ổ.

Ổ dùng chữ `E:`, hoặc chữ trống kế tiếp nếu `E:` đã có người dùng. Chuyển thư mục ecloud sang chỗ khác thì chạy lại `create-shortcut.cmd`.

## Giữ kho an toàn

Mỗi lần mở, ecloud kiểm tra mục 2 và 3, việc nào chưa làm thì nhắc.

1. **Cất mã khôi phục ở hai nơi ngoài máy này**, ví dụ ghi ra giấy và lưu trong trình quản lý mật khẩu. Đừng gửi mã qua chat.
2. **Bật mật khẩu hai lớp** trong Telegram: *Cài đặt → Quyền riêng tư và Bảo mật → Xác minh hai bước*.
3. **Thêm một tài khoản dự phòng.** Mở kênh chứa kho trên Telegram (lúc đầu tên là `ecloud storage`), thêm một tài khoản khác của chính bạn, đặt làm quản trị viên và cho quyền đăng, sửa, xoá tin nhắn, thêm quản trị viên. Phải làm khi tài khoản chính còn vào được.
4. **Thứ không thể mất thì giữ thêm một bản ở nơi khác**, như ổ cứng rời. Telegram khoá cả kênh thì tài khoản dự phòng cũng không vào được.
5. **Đừng xoá kênh hay tin nhắn trong đó.** Mỗi tin nhắn là một phần của file.

**Tài khoản chính bị khoá:** đóng ecloud, xoá `edrive.session` cùng các file `edrive.session-*` trong `%LOCALAPPDATA%\ecloud`, mở lại rồi đăng nhập bằng tài khoản dự phòng. Trên máy mới thì cài như bình thường, đăng nhập bằng tài khoản dự phòng và nhập mã khôi phục.

## Khi dùng

- File vừa chép vào chỉ chắc chắn đã lên kho khi cửa sổ báo `Đã lưu lên kho`.
- Muốn đổi ngôn ngữ, chữ cái ổ đĩa, chỗ để vùng tạm hay dung lượng vùng tạm thì xem `.env.example`. Vùng tạm chứa bản **đã giải mã** của file vừa mở, nên đừng đặt ở nơi người khác đọc được.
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

`src/words.ts` chứa mọi lời cửa sổ nói ra bằng từng ngôn ngữ, `src/gate.ts` lo đăng nhập và khôi phục, `src/catalog.ts` là sổ (SQLite), `src/store.ts` lo cây thư mục cùng việc đọc ghi, `src/server.ts` là cổng WebDAV nội bộ, còn rclone và WinFsp hiện nó thành ổ đĩa. Bài thử dùng Telegram giả, không đụng tới kho của bạn. Riêng `test:drive` còn dựng một ổ `X:` thật trong khoảng một phút.

Những chữ `edrive` còn lại trong code là tên cũ của dự án. **Đừng đổi**: chìa mã hoá và phiên đăng nhập phụ thuộc vào chúng.
