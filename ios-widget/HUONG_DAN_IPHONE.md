# 📱 Hướng Dẫn Cài Widget iPhone & Shortcut Nhắc Nhở (E2EE 0đ)

Widget **chỉ hiển thị các mục CHƯA LÀM** (việc cá nhân hôm nay + buổi tập Gym hôm nay & số hiệp còn lại + huy hiệu số việc quá hạn), **chạm vào là mở thẳng trang Checklist**.

## 🔒 Cam kết bảo mật Zero-Knowledge E2EE
- File [`ChecklistWidget.js`](./ChecklistWidget.js) **không chứa bất kỳ mật khẩu, token hay bí mật nào**.
- Khóa giải mã `AES-256-GCM` và session token chỉ lưu trong **iOS Keychain phần cứng** trên iPhone của bạn.
- Widget **CHỈ tải** `checklist_data.json` và `gym_data.json` — **tuyệt đối không tải `sheets_data.json`** (mật khẩu Facebook/Gmail/2FA).
- Khi mất mạng (offline), cache lưu tạm trên máy cũng là **bản đã mã hóa AES-256-GCM**, không lưu văn bản thô.
- Khi bạn bấm **Thoát mọi thiết bị** (hoặc đổi Mật khẩu Vault) trên Laptop/PWA, Widget sẽ tự khóa ngay lập tức.

---

## Phần 1: Cài Widget lên Màn hình chính & Màn hình khóa (3 phút)

### Bước 1 — Tải app Scriptable (miễn phí)
- Mở **App Store** trên iPhone → tải **Scriptable** (biểu tượng xanh dương, của *Simon B. Støvring*, miễn phí 100%).

### Bước 2 — Nạp script `ChecklistWidget`
- Mở trang Checklist trên iPhone: `https://tranhii00.github.io/my-checklist/`
- Bấm biểu tượng **Cài đặt (⚙️)** góc trên phải → chọn **Widget iPhone & Shortcut** → bấm **Sao chép code Widget**.
- Mở app **Scriptable** → bấm dấu **`+`** góc trên phải → **Dán (Paste)** toàn bộ code vào.
- Bấm vào tên *"Untitled Script"* ở trên cùng → đổi thành **`ChecklistWidget`** → bấm **Done**.
- Bấm nút **▶ (Play)** ở góc dưới phải để chạy lần đầu → nhập **Mật khẩu Vault** 1 lần → bấm **Đăng nhập & Lưu Keychain**.
- *(Mẹo)* Mở `https://tranhii00.github.io/my-checklist/` trên **Safari**, đăng nhập và tick **Ghi nhớ phiên** 1 lần để sau này chạm Widget là nhảy thẳng vào danh sách luôn không cần gõ lại mật khẩu.

### Bước 3 — Đặt Widget ra màn hình

#### A. Màn hình chính (Home Screen)
1. Nhấn giữ khoảng trống trên **Trang 1** Màn hình chính → bấm **`+`** (hoặc *Sửa → Thêm tiện ích*) góc trên trái.
2. Tìm **Scriptable** → chọn cỡ **Vừa (`4×2`)** *(gọn đẹp)* hoặc **Lớn (`4×4`)** *(hiện cả việc + từng bài Gym, khó quên nhất)* → **Thêm tiện ích**.
3. Nhấn giữ Widget vừa thêm → **Sửa tiện ích (Edit Widget)**:
   - **Script:** `ChecklistWidget`
   - **When Interacting:** `Open URL` *(hoặc giữ mặc định — code đã gắn sẵn link `https://tranhii00.github.io/my-checklist/`)*
   - **Parameter:** để **trống** *(hoặc nhập 1 trong các chế độ lọc bên dưới)*

#### B. Màn hình khóa (Lock Screen — liếc mắt là thấy)
1. Bật sáng màn hình (mở Face ID nhưng chưa vuốt lên) → nhấn giữ hình nền → **Tùy chỉnh → Màn hình khóa**.
2. Bấm vào **khung tiện ích dưới đồng hồ** (hoặc dòng ngày tháng trên đồng hồ) → chọn **Scriptable**:
   - **Khung chữ nhật** *(khuyên dùng nhất)*: hiện tổng số chưa làm, 2 việc đầu tiên, tiến độ Gym & số việc quá hạn.
   - **Khung tròn**: vòng tròn tiến độ `%` + số mục còn lại.
   - **1 dòng trên đồng hồ**: `☐ Còn X mục · Push A`.
3. Chạm vào ô Scriptable vừa đặt → chọn **Script:** `ChecklistWidget` → bấm **Xong**.

### 🎛️ Bảng tham số `Parameter` tùy chọn (cho Smart Stack / nhiều Widget)
| Parameter | Nội dung hiển thị |
| :--- | :--- |
| *(để trống)* hoặc `all` | Việc chưa làm hôm nay + Buổi Gym hôm nay + huy hiệu quá hạn |
| `tasks` | Chỉ việc cá nhân chưa làm (hiện việc quá hạn nếu hôm nay rỗng) |
| `gym` | Chỉ lịch tập Gym hôm nay & số hiệp còn lại *(rất hợp xếp chồng Smart Stack)* |
| `overdue` | Chỉ các việc quá hạn chưa xử lý |

> **Lưu ý iOS:** Khi bấm Widget Scriptable, iPhone sẽ nháy mở Scriptable ~0,2 giây rồi tự nhảy thẳng sang **Safari** tại trang Checklist (và ghi nhớ dấu mốc vừa mở từ Widget).

---

## Phần 2: Tự động cập nhật Widget ngay sau khi tick xong trên Web

Bình thường Apple chỉ cho Widget tự làm mới ngầm mỗi **5–30 phút**. Để **vừa tick trên web xong đóng Safari ra là Widget tự mất ngay các việc đã làm** (mà **không bị nháy app** khi bạn lướt Safari đọc báo bình thường), làm 1 Tự động hóa nhỏ sau:

1. Mở app **Phím tắt (Shortcuts)** → tab **Tự động hóa (Automation)** → bấm **`+`**.
2. Chọn **Ứng dụng (`App`)** → chọn **`Safari`** → chỉ tick **`Được đóng` (`Is Closed`)** → chọn **`Chạy ngay lập tức` (`Run Immediately`)** → **Tiếp**.
3. Chọn **Tự động hóa trống mới** → thêm đúng **3 tác vụ**:
   - **Tác vụ 1:** **Scriptable → Chạy tập lệnh (`Run Script`)**
     - Chọn **`ChecklistWidget`**
     - Bấm mũi tên **`>`**: **TẮT (OFF)** mục **`Run In App`**, điền **`Parameter`**: **`needs_refresh`**
     *(Tác vụ này chạy ngầm trong < 2ms nếu bạn không mới mở web từ Widget; chỉ trả `"1"` khi thật sự có việc vừa tick xong!)*
   - **Tác vụ 2:** **Nếu (`If`)** → `Kết quả tập lệnh` **là** `1`.
   - **Tác vụ 3** *(đặt vào giữa `Nếu / Kết thúc Nếu`)*:
     - **Scriptable → `Refresh All Widgets`** (`Làm mới tất cả tiện ích`)
     - **Trở về Màn hình chính (`Go to Home Screen`)**

> **Mẹo dùng tay 1 chạm:** Khi mở web từ Widget, đầu trang Checklist cũng có sẵn thanh nhỏ với nút **`↻ Cập nhật Widget`** (và góc chữ `↻ giờ` trên Widget Vừa/Lớn cũng bấm làm mới ngay được).

---

## Phần 3: Cài Apple Shortcuts nhắc nhở tự động (trị bệnh hay quên)

### 🌟 Kiểu thông minh (Khuyên dùng — chỉ báo khi thật sự còn việc chưa làm!)
1. Mở app **Phím tắt (Shortcuts)** trên iPhone → tab **Phím tắt** → bấm **`+`** tạo phím tắt mới, đặt tên **`Nhắc Checklist`**.
2. Thêm **3 tác vụ** theo đúng thứ tự:
   - **Tác vụ 1:** Tìm **Scriptable → Chạy tập lệnh (`Run Script`)**
     - Chọn tập lệnh: **`ChecklistWidget`**
     - Bấm mũi tên mở rộng **`>`**:
       - **TẮT (OFF)** mục **Chạy trong ứng dụng (`Run In App`)** *(rất quan trọng để chạy ngầm không bật app!)*
       - **Parameter (Tham số):** `notify` *(hoặc `notify_gym` cho nhắc giờ tập, `notify_all` để nhắc cả việc quá hạn khi hôm nay đã xong)*
   - **Tác vụ 2:** Tìm **Nếu (`If`)** → đặt điều kiện: `Kết quả tập lệnh` **có bất kỳ giá trị nào (`has any value`)**.
   - **Tác vụ 3** *(kéo vào nằm giữa `Nếu` và `Kết thúc Nếu`)*: Tìm **Hiển thị thông báo (`Show Notification`)**
     - Nội dung: chọn biến **`Kết quả tập lệnh` (`Shortcut Result`)**
     - Tiêu đề *(bấm mũi tên `>`)*: `Checklist chưa xong!`
3. Chạy thử nút **▶**: nếu hôm nay còn việc, iPhone sẽ bắn thông báo đích danh; **nếu đã tick xong 100%, nó tự im lặng không làm phiền!**

### ⏰ Gắn vào Tự động hóa (Automation)
Mở app **Phím tắt** → tab **Tự động hóa (Automation)** → bấm **`+`** → chọn **Chạy ngay lập tức (`Run Immediately`)** (tắt *"Hỏi trước khi chạy"*):
- **Mốc giờ vàng nên đặt:**
  - `07:30` sáng → chạy phím tắt `Nhắc Checklist` (tham số `notify`)
  - `12:30` trưa → chạy phím tắt `Nhắc Checklist` (tham số `notify`)
  - `17:15` chiều → chạy phím tắt nhắc Gym (tham số `notify_gym`)
  - `21:30` tối → chạy phím tắt rà cuối ngày (tham số `notify`)
- **Mẹo chống quên cực mạnh (Trigger theo App):**
  - Chọn **Ứng dụng (`App`)** → chọn `TikTok`, `Facebook`, `Instagram` → **Được mở (`Is Opened`)** → **Chạy ngay lập tức** → chạy `Nhắc Checklist`. Mỗi lần định lướt mạng mà còn việc chưa làm, banner nhắc sẽ trượt xuống ngay đầu màn hình!

### ⚡ Kiểu nhanh 30 giây (không cần Scriptable)
Trong tab **Tự động hóa (`Automation`)** → **`+`** → *Thời gian trong ngày* (`07:30`, `17:15`, `21:30`) → *Chạy ngay lập tức* → thêm tác vụ **Hiển thị thông báo**: *"Kiểm tra Checklist & Lịch tập hôm nay!"* (+ tùy chọn **Mở URL** `https://tranhii00.github.io/my-checklist/`).
