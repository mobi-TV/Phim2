import { notFound } from 'next/navigation';
import { getMoviesByType, slimMovieCard } from '@/lib/api';
import BrowseMoviesView from '@/components/BrowseMoviesView';
import Film4kCatalogSection from '@/components/Film4kCatalogSection';

export const revalidate = 180;

interface BrowseTypePageProps {
  params: Promise<{
    type: string;
  }>;
  searchParams: Promise<{
    page?: string;
    sort?: string;
    year?: string;
    lang?: string;
  }>;
}

const TYPE_TITLES: Record<string, string> = {
  'phim-bo': 'Phim Bộ',
  'phim-le': 'Phim Lẻ',
  'hoat-hinh': 'Phim Hoạt Hình',
  'tv-shows': 'TV Shows & Truyền Hình Thực Tế',
  'phim-moi-cap-nhat': 'Phim Mới Cập Nhật',
  'phim-thuyet-minh': 'Phim Thuyết Minh',
  'phim-le-thuyet-minh': 'Phim Lẻ Thuyết Minh',
  'phim-long-tieng': 'Phim Lồng Tiếng',
  'phim-vietsub': 'Phim Phụ Đề (Vietsub)',
  'phim-chieu-rap': 'Phim Chiếu Rạp',
  'phim-bom-tan': 'Phim Bom Tấn',
  'kho-auraflix': 'Kho Phim AuraFlix VIP (ViCDN FHD)',
  'kho-hieugaphim': 'Kho HieuGaPhim • Thuyết Minh AI Studio',
  'kho-film4k': 'Kho Phim Film4K Ultra HD',
};

export default async function BrowseTypePage({ params, searchParams }: BrowseTypePageProps) {
  const { type } = await params;
  const { page, sort, year, lang } = await searchParams;
  const currentPage = page ? parseInt(page, 10) || 1 : 1;

  const data = await getMoviesByType(type, currentPage);

  if (!data || !data.data || !data.data.items) {
    notFound();
  }

  const movies = data.data.items.map((m) => slimMovieCard(m));
  const title = TYPE_TITLES[type] || data.data.titlePage || 'Danh sách phim';
  const rawTotal = data.data.params?.pagination?.totalItems;
  const totalItems = typeof rawTotal === 'number' && rawTotal > 0 ? rawTotal : movies.length;
  const totalPages = Math.max(1, data.data.params?.pagination?.pageRanges || Math.ceil(totalItems / 20));

  if (type === 'kho-film4k') {
    return (
      <Film4kCatalogSection
        title={title}
        initialMovies={movies}
        initialTotalItems={totalItems}
        currentPage={currentPage}
        initialTotalPages={totalPages}
        basePath={`/danh-sach/${type}`}
        initialSort={sort}
        initialYear={year}
        initialLang={lang}
      />
    );
  }

  return (
    <section className="browse" id="browse" style={{ display: 'block', paddingTop: 84 }}>
      <div
        style={{
          padding: '16px var(--row-pad, 24px) 6px',
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <h1 className="browse__hero-title" id="browse-title" style={{ fontSize: '1.85rem', marginBottom: 0 }}>
          {title}
        </h1>
        <p className="browse__hero-count" id="browse-count" style={{ margin: 0 }}>
          Tổng cộng {totalItems} bộ phim
        </p>
      </div>

      <BrowseMoviesView
        initialMovies={movies}
        currentPage={currentPage}
        totalPages={totalPages}
        basePath={`/danh-sach/${type}`}
        initialSort={sort}
        initialYear={year}
        initialLang={lang}
        enrichTarget={{ kind: 'danh-sach', slug: type, page: currentPage }}
      />
    </section>
  );
}
