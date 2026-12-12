import { notFound } from 'next/navigation';
import { getMoviesByCountry, slimMovieCard } from '@/lib/api';
import BrowseMoviesView from '@/components/BrowseMoviesView';

export const revalidate = 180;

interface CountryPageProps {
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

export default async function CountryPage({ params, searchParams }: CountryPageProps) {
  const { slug } = await params;
  const { page, sort, year, lang } = await searchParams;
  const currentPage = page ? parseInt(page, 10) || 1 : 1;

  const data = await getMoviesByCountry(slug, currentPage);

  if (!data || !data.data || !data.data.items) {
    notFound();
  }

  const movies = data.data.items.map((m) => slimMovieCard(m));
  const title = data.data.titlePage || `Quốc gia: ${slug}`;
  const totalItems = data.data.params?.pagination?.totalItems || 200;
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
        basePath={`/quoc-gia/${slug}`}
        initialSort={sort}
        initialYear={year}
        initialLang={lang}
        enrichTarget={{ kind: 'quoc-gia', slug, page: currentPage }}
      />
    </section>
  );
}
