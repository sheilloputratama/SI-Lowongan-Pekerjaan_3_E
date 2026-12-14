import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client.js";
import { useAuth } from "../context/AuthContext.jsx";
import { Alert, Card, Empty, ScoreBar, Spinner, Tags, btnGhost, btnPrimary, inputCls } from "../components/ui.jsx";
import { CATEGORIES, JOB_TYPES, splitReq } from "../utils.js";

const PAGE_LIMIT = 6;

export default function JobSearch() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [filters, setFilters] = useState({
    q: searchParams.get("q") || "",
    location: searchParams.get("location") || "",
    job_type: searchParams.get("job_type") || "",
    category: searchParams.get("category") || "",
    sort_by: searchParams.get("sort_by") || "terbaru",
    page: Math.max(1, Number(searchParams.get("page")) || 1),
  });
  const [draftQ, setDraftQ] = useState(filters.q);
  const [draftLocation, setDraftLocation] = useState(filters.location);
  const [onlySaved, setOnlySaved] = useState(false);

  const [result, setResult] = useState(null); // { items, total, page, total_pages }
  const [error, setError] = useState("");
  const [togglingId, setTogglingId] = useState("");

  useEffect(() => {
    const next = {
      q: searchParams.get("q") || "",
      location: searchParams.get("location") || "",
      job_type: searchParams.get("job_type") || "",
      category: searchParams.get("category") || "",
      sort_by: searchParams.get("sort_by") || "terbaru",
      page: Math.max(1, Number(searchParams.get("page")) || 1),
    };
    setFilters(next);
    setDraftQ(next.q);
    setDraftLocation(next.location);
  }, [searchParams]);

  const syncParams = (next) => {
    const p = new URLSearchParams();
    Object.entries(next).forEach(([key, val]) => {
      if (key === "page" && Number(val) <= 1) return;
      if (key === "sort_by" && val === "terbaru") return;
      if (val) p.set(key, String(val));
    });
    setSearchParams(p);
  };

  // Debounce 350ms untuk input teks q dan location agar tidak spam request & kuota AI
  useEffect(() => {
    if (draftQ === filters.q && draftLocation === filters.location) return;
    const timer = setTimeout(() => {
      const next = { ...filters, q: draftQ, location: draftLocation, page: 1 };
      setFilters(next);
      syncParams(next);
    }, 350);
    return () => clearTimeout(timer);
  }, [draftQ, draftLocation]);

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    setError("");

    const fetchPromise = onlySaved && user?.role === "seeker"
      ? api.listBookmarks().then((items) => ({
          items,
          total: items.length,
          page: 1,
          total_pages: 1,
        }))
      : api.searchJobs({ ...filters, limit: PAGE_LIMIT }).then((r) => {
          if (Array.isArray(r)) {
            return { items: r, total: r.length, page: 1, total_pages: 1 };
          }
          return r;
        });

    fetchPromise
      .then((r) => !cancelled && setResult(r))
      .catch((e) => !cancelled && setError(e.message));

    return () => { cancelled = true; };
  }, [filters, onlySaved, user?.role]);

  const updateFilter = (k, v) => {
    const next = { ...filters, [k]: v, page: k === "page" ? v : 1 };
    setFilters(next);
    syncParams(next);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const next = { ...filters, q: draftQ, location: draftLocation, page: 1 };
    setFilters(next);
    syncParams(next);
  };

  const resetFilters = () => {
    const empty = { q: "", location: "", job_type: "", category: "", sort_by: "terbaru", page: 1 };
    setDraftQ("");
    setDraftLocation("");
    setOnlySaved(false);
    setFilters(empty);
    setSearchParams(new URLSearchParams());
  };

  const toggleBookmark = async (e, job) => {
    e.preventDefault();
    e.stopPropagation();
    if (user?.role !== "seeker") return;
    setTogglingId(job.id);
    try {
      if (job.bookmarked) {
        await api.removeBookmark(job.id);
      } else {
        await api.addBookmark(job.id);
      }
      setResult((prev) => {
        if (!prev) return prev;
        const nextItems = onlySaved && job.bookmarked
          ? prev.items.filter((x) => x.id !== job.id)
          : prev.items.map((x) => (x.id === job.id ? { ...x, bookmarked: !job.bookmarked } : x));
        return { ...prev, items: nextItems, total: onlySaved && job.bookmarked ? nextItems.length : prev.total };
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setTogglingId("");
    }
  };

  const jobs = result?.items || null;
  const isFiltered = Boolean(filters.q || filters.location || filters.job_type || filters.category || filters.sort_by !== "terbaru" || onlySaved);
  const hasScore = user?.role === "seeker" && jobs?.some((j) => j.match_score != null);

  return (
    <div className="space-y-6">
      {/* BREADCRUMB */}
      <nav className="flex items-center gap-2 text-xs text-[#616161]">
        <Link to="/" className="hover:text-[#1976d2] transition flex items-center gap-1">
          <span>🏠</span> Beranda
        </Link>
        <span>/</span>
        <span className="font-semibold text-[#212121]">Pencarian Lowongan</span>
      </nav>

      {/* TOP SEARCH BAR */}
      <form onSubmit={handleSearchSubmit} className="rounded-2xl bg-white border border-[#dfe5ec] p-4 shadow-xs">
        <div className="grid gap-3 sm:grid-cols-12">
          <div className="sm:col-span-6 relative flex items-center">
            <svg className="absolute left-3.5 h-5 w-5 text-[#616161]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
            </svg>
            <input
              type="text"
              className="w-full rounded-xl bg-[#F5F5F5] pl-11 pr-4 py-2.5 text-sm text-[#212121] outline-none border border-transparent focus:border-[#1976d2] focus:bg-white"
              placeholder="Cari posisi, keahlian, atau nama perusahaan..."
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
            />
          </div>

          <div className="sm:col-span-4 relative flex items-center">
            <svg className="absolute left-3.5 h-5 w-5 text-[#616161]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/>
            </svg>
            <input
              type="text"
              className="w-full rounded-xl bg-[#F5F5F5] pl-11 pr-4 py-2.5 text-sm text-[#212121] outline-none border border-transparent focus:border-[#1976d2] focus:bg-white"
              placeholder="Kota atau Remote..."
              value={draftLocation}
              onChange={(e) => setDraftLocation(e.target.value)}
            />
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              className={`${btnPrimary} w-full py-2.5 rounded-xl text-sm font-semibold flex items-center justify-center gap-1.5`}
            >
              Cari
            </button>
          </div>
        </div>
      </form>

      {/* 2-COLUMN LAYOUT */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* SIDEBAR FILTER */}
        <aside className="lg:col-span-3 space-y-4">
          <Card className="p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-[#dfe5ec] pb-3">
              <h3 className="font-bold text-sm text-[#212121] flex items-center gap-2">
                <span>⚡</span> Filter Lowongan
              </h3>
              {isFiltered && (
                <button type="button" onClick={resetFilters} className="text-xs text-[#1976d2] font-semibold hover:underline">
                  Reset
                </button>
              )}
            </div>

            {user?.role === "seeker" && (
              <label className="flex items-center justify-between gap-2 rounded-xl bg-[#F5F5F5] px-3 py-2.5 text-xs font-semibold text-[#212121] cursor-pointer">
                <span>★ Hanya Lowongan Tersimpan</span>
                <input
                  type="checkbox"
                  checked={onlySaved}
                  onChange={(e) => setOnlySaved(e.target.checked)}
                  className="rounded text-[#1976d2]"
                />
              </label>
            )}

            {/* Urutan */}
            <div>
              <label className="block text-xs font-bold text-[#212121] mb-2">Urutkan Hasil</label>
              <select
                className={`${inputCls} text-xs py-2`}
                value={filters.sort_by}
                disabled={onlySaved}
                onChange={(e) => updateFilter("sort_by", e.target.value)}
              >
                <option value="terbaru">Terbaru Dipasang</option>
                <option value="skor" disabled={user?.role !== "seeker"}>Kecocokan CV Tertinggi</option>
              </select>
              {user?.role !== "seeker" && (
                <p className="mt-1 text-[10px] text-[#616161]">Filter skor memerlukan akun pencari kerja</p>
              )}
            </div>

            {/* Tipe Pekerjaan */}
            <div>
              <label className="block text-xs font-bold text-[#212121] mb-2">Tipe Pekerjaan</label>
              <div className="space-y-1.5 text-xs">
                <label className="flex items-center gap-2 cursor-pointer text-[#616161] hover:text-[#212121]">
                  <input
                    type="radio"
                    name="job_type"
                    checked={!filters.job_type}
                    disabled={onlySaved}
                    onChange={() => updateFilter("job_type", "")}
                    className="text-[#1976d2]"
                  />
                  <span>Semua Tipe</span>
                </label>
                {JOB_TYPES.map((t) => (
                  <label key={t} className="flex items-center gap-2 cursor-pointer text-[#616161] hover:text-[#212121]">
                    <input
                      type="radio"
                      name="job_type"
                      checked={filters.job_type === t}
                      disabled={onlySaved}
                      onChange={() => updateFilter("job_type", t)}
                      className="text-[#1976d2]"
                    />
                    <span>{t}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Kategori Bidang */}
            <div>
              <label className="block text-xs font-bold text-[#212121] mb-2">Kategori Bidang</label>
              <select
                className={`${inputCls} text-xs py-2`}
                value={filters.category}
                disabled={onlySaved}
                onChange={(e) => updateFilter("category", e.target.value)}
              >
                <option value="">Semua Kategori</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </Card>
        </aside>

        {/* RESULTS COLUMN */}
        <section className="lg:col-span-9 space-y-4">
          <Alert>{error}</Alert>

          {!jobs && !error ? (
            <Spinner text="Mencari lowongan pekerjaan..." />
          ) : jobs && jobs.length === 0 ? (
            <Empty>
              <div className="space-y-2 py-4">
                <p className="font-bold text-base text-[#212121]">
                  {onlySaved ? "Belum ada lowongan yang Anda simpan." : "Tidak ada lowongan yang sesuai kriteria."}
                </p>
                <p className="text-xs text-[#616161]">
                  {onlySaved
                    ? "Klik tombol ☆ Simpan pada kartu lowongan untuk menyimpannya di sini."
                    : "Cobalah mengubah filter kata kunci atau reset filter Anda."}
                </p>
                {isFiltered && (
                  <button type="button" className={`${btnPrimary} mt-3 text-xs`} onClick={resetFilters}>
                    Tampilkan Semua Lowongan
                  </button>
                )}
              </div>
            </Empty>
          ) : jobs && (
            <>
              <div className="flex items-center justify-between text-xs text-[#616161] px-1">
                <span>
                  Menampilkan <strong>{jobs.length}</strong> dari <strong>{result.total}</strong> lowongan kerja aktif
                </span>
                {isFiltered && <span className="text-[#1976d2] font-semibold">Filter Aktif Diterapkan</span>}
              </div>

              {user?.role === "seeker" && !hasScore && (
                <div className="rounded-xl bg-[#eaf3fc] border border-[#1976d2]/20 p-3.5 text-xs text-[#1976d2] flex items-center justify-between gap-2">
                  <span>💡 Unggah berkas CV Anda untuk mengaktifkan skor kecocokan otomatis pada setiap lowongan.</span>
                  <Link to="/cv" className="font-bold underline hover:text-[#1565c0] shrink-0">Unggah CV →</Link>
                </div>
              )}

              <div className="space-y-3">
                {jobs.map((j) => (
                  <Link key={j.id} to={`/jobs/${j.id}`} className="block group">
                    <Card className="p-5 transition hover:border-[#1976d2] hover:shadow-md">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="flex items-start gap-3.5">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#eaf3fc] font-bold text-[#1976d2] border border-[#1976d2]/20 text-base">
                            {j.company_name ? j.company_name.charAt(0).toUpperCase() : "P"}
                          </div>

                          <div className="space-y-1">
                            <h2 className="font-bold text-base text-[#212121] group-hover:text-[#1976d2] transition leading-snug">
                              {j.title}
                            </h2>
                            <p className="text-xs font-semibold text-[#1976d2]">{j.company_name}</p>
                            <p className="text-xs text-[#616161] flex flex-wrap items-center gap-2 pt-0.5">
                              <span>📍 {j.location}</span>
                              <span>•</span>
                              <span>🕒 {j.job_type}</span>
                              <span>•</span>
                              <span>📁 {j.category}</span>
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 sm:self-start">
                          <ScoreBar score={j.match_score} />
                          {user?.role === "seeker" && (
                            <button
                              type="button"
                              disabled={togglingId === j.id}
                              onClick={(e) => toggleBookmark(e, j)}
                              title={j.bookmarked ? "Hapus dari simpanan" : "Simpan lowongan"}
                              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                                j.bookmarked
                                  ? "border-[#1976d2] bg-[#eaf3fc] text-[#1976d2]"
                                  : "border-[#dfe5ec] bg-white text-[#616161] hover:border-[#1976d2] hover:text-[#1976d2]"
                              }`}
                            >
                              {j.bookmarked ? "★" : "☆"}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-[#dfe5ec]/60 flex flex-wrap items-center justify-between gap-3">
                        <Tags items={splitReq(j.requirements)} />
                        <span className="text-xs font-semibold text-[#1976d2] group-hover:underline flex items-center gap-1">
                          Lihat Detail Lowongan <span>→</span>
                        </span>
                      </div>
                    </Card>
                  </Link>
                ))}
              </div>

              {/* PAGINATION */}
              {result.total_pages > 1 && (
                <div className="flex items-center justify-between pt-3 border-t border-[#dfe5ec]">
                  <button
                    type="button"
                    disabled={result.page <= 1}
                    onClick={() => updateFilter("page", result.page - 1)}
                    className={`${btnGhost} text-xs py-1.5 px-3`}
                  >
                    ← Sebelumnya
                  </button>
                  <div className="flex items-center gap-1">
                    {Array.from({ length: result.total_pages }, (_, idx) => idx + 1).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => updateFilter("page", p)}
                        className={`h-8 w-8 rounded-lg text-xs font-semibold transition ${
                          p === result.page
                            ? "bg-[#1976d2] text-white"
                            : "bg-white border border-[#dfe5ec] text-[#616161] hover:border-[#1976d2]"
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={result.page >= result.total_pages}
                    onClick={() => updateFilter("page", result.page + 1)}
                    className={`${btnGhost} text-xs py-1.5 px-3`}
                  >
                    Berikutnya →
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
