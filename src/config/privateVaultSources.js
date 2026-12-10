/**
 * ============================================================================
 * KHO PHIM RIÊNG TƯ — CẤU HÌNH NGUỒN ĐỘC LẬP (PRIVATE VAULT SOURCES)
 * ============================================================================
 *
 * File JS riêng biệt để bạn tự thêm / chỉnh sửa các nguồn phim cá nhân trên GitHub.
 *
 * ĐẶC ĐIỂM HOẠT ĐỘNG ĐỘC LẬP:
 * - Toàn bộ các nguồn khai báo trong file này CHỈ chạy bên trong mục ẩn
 *   "Kho Phim Riêng Tư" (mở bằng cách bấm 7 lần liên tiếp vào logo trang web).
 * - KHÔNG trộn vào Trang chủ, Tìm kiếm chung, Thể loại hay Lịch sử xem chung.
 * - Khi đóng tab trình duyệt hoặc bấm nút "Khóa ngay", danh mục sẽ tự ẩn hoàn toàn.
 *
 * HƯỚNG DẪN THÊM NGUỒN MỚI:
 * 1. Copy một mẫu cấu hình bên dưới vào mảng `PRIVATE_VAULT_SOURCES`.
 * 2. Đặt `enabled: true` và điền `baseUrl` cùng các đường dẫn endpoint của nguồn bạn.
 * 3. Nếu nguồn có nhiều hơn 1 API, cứ thêm nhiều object vào mảng — mỗi nguồn sẽ
 *    hiển thị thành 1 tab độc lập trong Kho Phim Riêng Tư.
 * 4. Commit lên GitHub là hệ thống tự nhận diện ngay, không cần sửa file nào khác.
 *
 * CÁC ĐỊNH DẠNG API HỖ TRỢ SẴN:
 * - `format: 'standard-v1'` : Dạng REST JSON phổ biến (/api/danh-sach, /api/tim-kiem,
 *                             /api/the-loai, /api/nam, /api/phim/{slug} hoặc /phim/{slug})
 * - `format: 'maccms-json'` : Dạng MacCMS / AppleCMS (/api.php/provide/vod/?ac=detail)
 *
 * LƯU Ý BẢO MẬT:
 * - Chỉ điền URL công khai bắt đầu bằng `https://` (hoặc `http://`).
 * - KHÔNG lưu mật khẩu hoặc API key bí mật trực tiếp trong file này nếu repo là public;
 *   nếu cần token riêng, hãy khai báo tên biến môi trường qua `authEnvVar` (đặt giá trị
 *   trong file `.env` hoặc Secrets trên server).
 * ============================================================================
 */

export const PRIVATE_VAULT_CONFIG = {
  /** Số lần bấm vào logo để mở khóa Kho Phim Riêng Tư */
  unlockClicks: 7,
  /** Khoảng thời gian tối đa giữa các lần bấm (ms) */
  tapWindowMs: 4500,
  /** Tên hiển thị của góc ẩn */
  vaultTitle: 'Kho Phim Riêng Tư',
};

/**
 * Danh sách các nguồn phim độc lập dành riêng cho Kho Phim Riêng Tư.
 *
 * @type {Array<{
 *   id: string,
 *   name: string,
 *   description?: string,
 *   enabled: boolean,
 *   format: 'standard-v1' | 'maccms-json',
 *   baseUrl: string,
 *   imageBaseUrl?: string,
 *   timeoutMs?: number,
 *   authEnvVar?: string,
 *   authHeaderName?: string,
 *   authPrefix?: string,
 *   endpoints: {
 *     latest?: string,
 *     list?: string,
 *     search?: string,
 *     detail?: string,
 *     detailFallback?: string,
 *     categories?: string,
 *     years?: string,
 *     codes?: string,
 *     codeDetail?: string,
 *     actors?: string,
 *   },
 *   queryParams?: {
 *     page?: string,
 *     limit?: string,
 *     keyword?: string,
 *     category?: string,
 *     year?: string,
 *     country?: string,
 *     type?: string,
 *     status?: string,
 *     detailId?: string,
 *   }
 * }>}
 */
export const PRIVATE_VAULT_SOURCES = [
  {
    id: 'vsphim-private',
    name: 'VSPhim (Riêng tư)',
    description: 'Nguồn cá nhân chạy độc lập trong Kho Phim Riêng Tư',
    enabled: true,
    format: 'standard-v1',
    baseUrl: 'https://nguon.vsphim.com',
    imageBaseUrl: '',
    timeoutMs: 10000,
    endpoints: {
      latest: '/api/danh-sach/phim-moi-cap-nhat',
      list: '/api/danh-sach',
      search: '/api/tim-kiem',
      detail: '/api/phim/{slug}',
      detailFallback: '/phim/{slug}',
      categories: '/api/the-loai',
      years: '/api/nam',
      codes: '/api/code',
      codeDetail: '/api/code/{code}',
      actors: '/api.php/provide/actor?ac=list&at=json',
    },
    queryParams: {
      page: 'page',
      limit: 'limit',
      keyword: 'keyword',
      category: 'category',
      year: 'year',
      country: 'country',
      type: 'type',
      status: 'status',
    },
  },
];

