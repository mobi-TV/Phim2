import { notFound } from 'next/navigation';
import { getMoviesByGenre, slimMovieCard } from '@/lib/api';
import BrowseMoviesView from '@/components/BrowseMoviesView';

export const revalidate = 180;

interface GenrePageProps {
  params: Promise<{
    slug: string;
  }>;
  searchParams: Promise<{
    page?: string;
    sort?: string;
    year?: string;
    lang?: string;
  }>;
}

const GENRE_TITLES: Record<string, string> = {
  'hanh-dong': 'Phim Hành Động',
  'tinh-cam': 'Phim Tình Cảm',
  'hai-huoc': 'Phim Hài Hước',
  'co-trang': 'Phim Cổ Trang',
  'tam-ly': 'Phim Tâm Lý',
  'hinh-su': 'Phim Hình Sự',
  'chien-tranh': 'Phim Chiến Tranh',
  'the-thao': 'Phim Thể Thao',
  'vo-thuat': 'Phim Võ Thuật',
  'vien-tuong': 'Phim Viễn Tưởng',
  'phieu-luu': 'Phim Phiêu Lưu',
  'khoa-hoc': 'Phim Khoa Học',
  'kinh-di': 'Phim Kinh Dị',
  'am-nhac': 'Phim Âm Nhạc',
  'than-thoai': 'Phim Thần Thoại',
  'tai-lieu': 'Phim Tài Liệu',
  'gia-dinh': 'Phim Gia Đình',
  'chinh-kich': 'Phim Chính Kịch',
  'bi-an': 'Phim Bí Ẩn',
  'hoc-duong': 'Phim Học Đường',
  'kinh-dien': 'Phim Kinh Điển',
  'anime': 'Phim Anime Nhật Bản',
};

export default async function GenrePage({ params, searchParams }: GenrePageProps) {
  const { slug } = await params;
  const { page, sort, year, lang } = await searchParams;
  const currentPage = page ? parseInt(page, 10) || 1 : 1;

  const data = await getMoviesByGenre(slug, currentPage);

  if (!data || !data.data || !data.data.items) {
    notFound();
  }

  const movies = data.data.items.map((m) => slimMovieCard(m));
  const title = GENRE_TITLES[slug] || data.data.titlePage || `Thể loại: ${slug}`;
  const totalItems = data.data.params?.pagination?.totalItems || (movies.length > 0 ? 200 : 0);
  const totalPages = Math.max(1, data.data.params?.pagination?.pageRanges || Math.ceil(totalItems / 20));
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
        basePath={`/the-loai/${slug}`}
        initialSort={sort}
        initialYear={year}
        initialLang={lang}
        enrichTarget={{ kind: 'the-loai', slug, page: currentPage }}
      />
    </section>
  );
}
