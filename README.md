# Personal Daily Checklist & Vault 24/7 (PWA)

Ứng dụng web PWA chạy 24/7 trên điện thoại & máy tính, tích hợp:
- **Checklist cá nhân** theo ngày / toàn bộ / lịch sử chuỗi kỷ luật.
- **Lịch tập Gym** tick riêng từng hiệp (`Hiệp 1`, `Hiệp 2`, ...), log tạ `kg`, Review tuần & đồng bộ Sheet.
- **Quản lý Bảng Tính (Sheets)** và điều khiển **Auto Facebook** từ xa khi Laptop đang mở.

## Kiến trúc bảo mật (Zero-Knowledge E2EE)
- **Lưu trữ riêng tư**: Đồng bộ qua **Cloudflare Workers + Cloudflare D1** (API từ chối mọi request chưa đăng nhập với `HTTP 401` và từ chối mọi dữ liệu chưa mã hóa với `HTTP 400`).
- **Mã hóa đầu-cuối (End-to-End Encryption)**: Toàn bộ dữ liệu Checklist, Gym, Sheets và trạng thái Tunnel được mã hóa ngay trên trình duyệt/Laptop bằng **AES-256-GCM** (khóa dẫn xuất từ Mật khẩu Vault qua **PBKDF2-SHA256, 100.000 vòng**). Server Cloudflare không bao giờ thấy mật khẩu gốc hoặc khóa giải mã.
- **Chống dò mật khẩu**: Khóa tạm thời 15 phút sau 5 lần nhập sai liên tiếp (`HTTP 429`).
- **Không lưu khóa/token cứng trong mã nguồn** và không đính kèm token/PIN trên URL hay mã QR.
- **Quản lý thiết bị & Khóa khẩn cấp**: Hỗ trợ xem danh sách thiết bị đang đăng nhập, khóa máy hiện tại (xóa cache tạm) và thu hồi toàn bộ phiên từ xa chỉ với 1 chạm.
