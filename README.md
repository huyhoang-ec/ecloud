# ecloud

Kho file cá nhân: dữ liệu nằm trên Telegram của chính bạn, đã mã hoá trước khi gửi. Dùng như một ổ đĩa trong Windows, hoặc qua trang web.

*A personal, end-to-end encrypted file store on top of your own Telegram account. Use it as a Windows drive or in the browser. The interface is in Vietnamese.*

## Có gì

- **Ổ đĩa `E:` trong File Explorer.** Thấy đủ thư mục và đường dẫn, nhưng file không nằm sẵn trong máy. Mở file nào thì chỉ lấy phần cần đọc. Phần mềm khác, kể cả trợ lý AI chạy trên máy, đọc nó như một ổ bình thường.
- **Tạo, sửa, đổi tên, xoá.** Xoá và ghi đè đưa bản cũ vào thùng rác 30 ngày. Đứt mạng hay tắt máy giữa chừng thì lần sau gửi tiếp.
- **Trang web** để xem, tải lên, tìm kiếm, phát video và khôi phục từ thùng rác.
- **Mã hoá đầu-cuối** bằng AES-256-GCM. Telegram không thấy nội dung lẫn tên file. Supabase giữ tên file và cây thư mục, không giữ nội dung.
- Mỗi người tự dựng kho riêng, không có máy chủ chung.
- Giấy phép [MIT](LICENSE).

## Cần biết trước khi dùng

- Đây là dự án cá nhân, không liên quan tới Telegram. Tài khoản Telegram bị khoá thì có thể mất cả kho, nên **thứ không thể mất hãy giữ thêm một bản ở nơi khác**.
- Mất cả mật khẩu mã hoá lẫn mã khôi phục thì không ai mở lại được file.
- Tốc độ phụ thuộc Telegram và đường mạng. Dự án code có hàng nghìn file nhỏ thì nên để trên ổ cứng.
- Supabase gói miễn phí tạm dừng project sau khoảng một tuần không dùng, phải vào bật lại.

## Cài đặt

Cần Windows 10/11, [Node.js 24](https://nodejs.org) trở lên, một tài khoản [Supabase](https://supabase.com) và một tài khoản Telegram.

### 1. Tạo sổ trên Supabase

1. Tạo một project mới.
2. Mở **SQL Editor**, dán toàn bộ [`supabase/schema.sql`](supabase/schema.sql) rồi bấm **Run**.
3. Vào **Authentication → Users**, thêm một người dùng bằng email và mật khẩu, đánh dấu đã xác nhận email. Tài khoản được xác nhận đầu tiên là chủ kho.
4. Trong cài đặt Authentication, tắt cho phép đăng ký mới.

### 2. Tải code và điền cấu hình

```
git clone https://github.com/huyhoang-ec/ecloud.git
cd ecloud
npm ci
copy .env.example .env
```

Mở `.env`, điền địa chỉ project và khoá **publishable** của Supabase. Đừng bao giờ dùng khoá secret ở đây.

### 3. Lập kho, chỉ làm một lần

```
npm run dev
```

Trang web mở ra trên máy bạn và hỏi lần lượt: đăng nhập, `API_ID` và `API_HASH` lấy ở [my.telegram.org](https://my.telegram.org), đăng nhập Telegram, rồi đặt mật khẩu mã hoá. **Cất mã khôi phục ở nơi an toàn.**

### 4. Mở ổ đĩa

Bấm đúp `drive\create-shortcut.cmd` để có biểu tượng **ecloud** ngoài màn hình, rồi mở biểu tượng đó. Lần đầu nó sẽ:

- hỏi trước khi cài hai phần mềm miễn phí [WinFsp](https://winfsp.dev) và [rclone](https://rclone.org);
- hỏi đăng nhập, sau đó nhớ lại cho những lần sau.

Đóng cửa sổ ecloud là tắt ổ. File vừa chép vào chỉ chắc chắn đã lên kho khi cửa sổ báo `Đã lưu lên kho`.

Muốn đổi chữ cái ổ đĩa, chỗ để vùng tạm hay dung lượng vùng tạm thì sửa các dòng `ECLOUD_...` trong `.env`. Vùng tạm chứa bản **đã giải mã** của file vừa mở, nên đừng đặt ở nơi người khác đọc được.

### Đưa trang web lên mạng (không bắt buộc)

Bỏ mục `git` trong `vercel.json`, nhập repo vào [Vercel](https://vercel.com) và khai báo hai biến `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY`. Chỉ dùng ổ đĩa thì không cần bước này.

## Dành cho người sửa code

| Thư mục | Nội dung |
|---|---|
| `app/` | Trang web, và phần dùng chung: mã hoá, sổ, Telegram |
| `drive/` | Ổ đĩa Windows: cổng WebDAV nội bộ, rclone và WinFsp lo phần hiện ổ |
| `supabase/` | Các bảng, quyền truy cập và hàm của sổ |

```
npm run check            # kiểm tra kiểu của trang web
cd drive && npm run check && npm test
```

Bài thử của ổ đĩa dùng kho giả và dựng một ổ `X:` thật trong vài phút. Nó không đụng tới kho của bạn.

Trang web không còn được phát triển thêm, và `vercel.json` đã tắt tự cập nhật.

Những chữ `edrive` còn lại trong code là tên cũ của dự án. **Đừng đổi**: chìa mã hoá và các bản sao lưu đã có phụ thuộc vào chúng.
