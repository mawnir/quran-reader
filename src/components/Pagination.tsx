import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPrev: () => void;
  onNext: () => void;
}

export const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalPages,
  onPrev,
  onNext,
}) => {
  if (totalPages <= 1) return null;

  const pageButton =
    'flex items-center gap-1.5 px-3 py-2 sm:px-4 rounded-full border border-border-subtle bg-bg-base text-text-heading text-xs sm:text-sm font-medium hover:border-accent/40 hover:text-accent transition-colors disabled:opacity-30 disabled:hover:border-border-subtle disabled:hover:text-text-heading';

  return (
    <div className="flex items-center justify-between gap-2 bg-bg-surface border border-border-subtle rounded-2xl p-2 sm:p-3 shadow-xs">
      <button onClick={onPrev} disabled={currentPage === 0} className={pageButton}>
        <ChevronRight className="w-5 h-5" />
        <span>السابقة</span>
      </button>

      <div className="text-xs sm:text-sm font-medium text-text-muted flex items-center gap-2 whitespace-nowrap">
        <span>صفحة {new Intl.NumberFormat('ar-EG').format(currentPage + 1)}</span>
        <span className="w-1 h-1 rounded-full bg-border-input" />
        <span>
          {new Intl.NumberFormat('ar-EG').format(currentPage + 1)} / {new Intl.NumberFormat('ar-EG').format(totalPages)}
        </span>
      </div>

      <button onClick={onNext} disabled={currentPage === totalPages - 1} className={pageButton}>
        <span>التالية</span>
        <ChevronLeft className="w-5 h-5" />
      </button>
    </div>
  );
};
