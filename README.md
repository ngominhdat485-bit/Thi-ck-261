# Thi-CK-261 — Web tổng hợp đề thi thử

Trang web tĩnh gom toàn bộ đề thi thử HTML của đợt thi **Thi-CK-261** theo từng thư mục môn học (`mon/<ten-mon>/`), chạy mượt trên cả máy tính và điện thoại (GitHub Pages), tự lưu tiến độ trên trình duyệt — không cần xuất file kết quả JSON hay gửi tệp qua lại.

## Cấu trúc thư mục
- `index.html`: Trang chủ chọn môn, tìm kiếm, xem tiến độ đã làm trên thiết bị hiện tại và mục ủng hộ VietQR.
- `sync.js`: Đồng bộ 2 chiều qua Firebase (Email/Mật khẩu + Google Popup → Firestore `thi-exam-hub`), tự trộn tiến độ giữa điện thoại và laptop, tự bỏ qua an toàn khi mở offline.
- `donate.js` & `assets/donate-qr.jpg`: Hộp thoại mã VietQR ủng hộ (có nút tải ảnh QR cho điện thoại) dùng chung trên trang chủ và mọi trang môn; tự chép sang đợt thi mới khi chạy `new-period`.
- `catalog.json`: Danh mục môn và bộ đề (được `scripts/hub.mjs` tự động sinh).
- `mon/<slug-mon>/index.html`: Trang đề thi thử đầy đủ của môn đó (giữ nguyên toàn bộ tính năng của đề HTML, ẩn nút `Xuất KQ`, thêm nút `← Danh sách môn`).
- `scripts/hub.mjs`: Công cụ Node.js không phụ thuộc gói ngoài để thêm/cập nhật môn và tạo đợt thi mới.

## 1. Đẩy lên GitHub Pages (chỉ làm 1 lần cho đợt thi)
1. Tạo một repository mới trên GitHub (ví dụ `thi-ck-261`, chọn **Public** để dùng GitHub Pages miễn phí).
2. Chạy lệnh nối remote và đẩy lên:
   ```powershell
   git remote add origin https://github.com/<ten-github-cua-ban>/thi-ck-261.git
   git branch -M main
   git push -u origin main
   ```
3. Trên GitHub → **Settings → Pages → Build and deployment**: chọn **Deploy from a branch**, nhánh `main`, thư mục `/ (root)` → bấm **Save**.
4. Sau ~30–60 giây, mở link `https://<ten-github-cua-ban>.github.io/thi-ck-261/`.

## 2. Thêm hoặc cập nhật đề mới của một môn
Khi AGY tạo bản đề mới (ví dụ `Hệ_truyền_động_điện_bản_8.0.html` hoặc môn mới):
```powershell
node scripts/hub.mjs add --subject "Hệ truyền động điện" --slug he-truyen-dong-dien --file "C:\duong\dan\Hệ_truyền_động_điện_bản_8.0.html"
git add .
git commit -m "Cap nhat de mon He truyen dong dien"
git push
```
*(Nếu muốn đặt nhiều tệp đề rời trong cùng 1 môn thay vì gộp 1 file, thêm `--doc de-giua-ky.html --label "Đề giữa kỳ"`.)*

## 3. Tạo web mới cho đợt thi sau (ví dụ `Thi-GK-262`)
```powershell
node scripts/hub.mjs new-period --name "Thi-GK-262" --out "../thi-gk-262"
```
Sau đó `git init` trong thư mục đợt thi mới và đẩy lên repo GitHub Pages mới.
