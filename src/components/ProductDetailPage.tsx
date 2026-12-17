import React, { useState, useEffect, useMemo } from 'react';
import { ChevronLeft, ChevronRight, ShoppingBag, Truck, Calendar, Sparkles, Scale, Info, CheckCircle2, CalendarDays, X, ZoomIn, HelpCircle, Loader2, RefreshCw } from 'lucide-react';
import { Product } from '../types';
import { getProducts, subscribeProducts, getProductStockForVersion, isProductSoldOut, isProductsLoaded, isFirestoreProductsLoaded, convertToSlug, getProductGalleryImages } from '../utils/products';

interface ProductDetailPageProps {
  id: number | null;
  slug?: string | null;
  addToCart: (product: Product, quantity?: number, version?: string) => void;
  setCurrentPage: (page: string) => void;
}

interface ImageFingerprint {
  ratio: number;
  pixels: Uint8ClampedArray;
}

const computeDataImageFingerprint = (src: string): Promise<ImageFingerprint | null> => {
  return new Promise((resolve) => {
    if (!src || !src.startsWith('data:image/')) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(null);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, 16, 16);
        const data = ctx.getImageData(0, 0, 16, 16).data;
        resolve({ ratio: w / h, pixels: data });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
};

const areFingerprintsVisuallySame = (a: ImageFingerprint, b: ImageFingerprint): boolean => {
  if (Math.abs(a.ratio - b.ratio) > 0.03) return false;
  let totalDiff = 0;
  const len = Math.min(a.pixels.length, b.pixels.length);
  if (len === 0) return false;
  for (let i = 0; i < len; i += 4) {
    totalDiff += Math.abs(a.pixels[i] - b.pixels[i]);
    totalDiff += Math.abs(a.pixels[i + 1] - b.pixels[i + 1]);
    totalDiff += Math.abs(a.pixels[i + 2] - b.pixels[i + 2]);
  }
  const avgDiffPerChannel = totalDiff / ((len / 4) * 3);
  return avgDiffPerChannel <= 4.5;
};

export default function ProductDetailPage({ id, slug, addToCart, setCurrentPage }: ProductDetailPageProps) {
  const [productsList, setProductsList] = useState<Product[]>(() => getProducts());
  const [hasRemoteLoaded, setHasRemoteLoaded] = useState<boolean>(() => isFirestoreProductsLoaded());
  const [isLoading, setIsLoading] = useState<boolean>(() => !isFirestoreProductsLoaded());
  const [waitTimedOut, setWaitTimedOut] = useState<boolean>(false);

  useEffect(() => {
    const unsubscribe = subscribeProducts((list, isLoaded) => {
      setProductsList(list);
      if (isLoaded) {
        setHasRemoteLoaded(true);
        setIsLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    setWaitTimedOut(false);
    const timer = setTimeout(() => {
      setWaitTimedOut(true);
    }, 4500);
    return () => clearTimeout(timer);
  }, [id, slug]);

  // Gracefully find product by ID or Slug or fallback to first if no ID/slug passed
  const product = productsList.find(p => {
    if (id !== null && id !== undefined && Number(p.id) === Number(id)) return true;
    if (slug) {
      const pSlug = convertToSlug(p.name);
      if (pSlug === slug || String(p.id) === slug) return true;
    }
    return false;
  }) || (id === null && !slug ? productsList[0] : undefined);
  
  // States of current variants selector
  const hasMultiTier = !!(product?.attribute1Name && Array.isArray(product?.attribute1Options) && product.attribute1Options.length > 0);

  // Dedupe URLs & filter empty/null/undefined via shared gallery helper
  const rawUniqueImages = useMemo(
    () => getProductGalleryImages(product),
    [product?.id, product?.image, product?.images]
  );

  const [allImages, setAllImages] = useState<string[]>(rawUniqueImages);

  // Sync synchronously & also filter legacy double-compressed Base64 clones if present
  useEffect(() => {
    setAllImages(rawUniqueImages);

    const dataUrlsCount = rawUniqueImages.filter(u => u.startsWith('data:image/')).length;
    if (rawUniqueImages.length <= 1 || dataUrlsCount < 2) {
      return;
    }

    let cancelled = false;
    (async () => {
      const fingerprints = await Promise.all(
        rawUniqueImages.map(src => computeDataImageFingerprint(src))
      );
      if (cancelled) return;

      const keptIndices: number[] = [];
      for (let i = 0; i < rawUniqueImages.length; i++) {
        const fp = fingerprints[i];
        if (!fp) {
          keptIndices.push(i);
          continue;
        }
        const isClone = keptIndices.some(prevIdx => {
          const prevFp = fingerprints[prevIdx];
          return prevFp ? areFingerprintsVisuallySame(prevFp, fp) : false;
        });
        if (!isClone) {
          keptIndices.push(i);
        }
      }

      const deduped = keptIndices.map(idx => rawUniqueImages[idx]);
      if (!cancelled && deduped.length !== rawUniqueImages.length) {
        setAllImages(deduped);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [rawUniqueImages]);

  const [activeImage, setActiveImage] = useState(rawUniqueImages[0] || '');

  // Lightbox Modal state for full resolution zoom
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  useEffect(() => {
    if (allImages.length === 0) {
      setActiveImage('');
      return;
    }
    setActiveImage(prev => (prev && allImages.includes(prev) ? prev : allImages[0]));
    setLightboxIndex(prev => (prev >= allImages.length ? 0 : prev));
  }, [allImages]);

  // Keyboard navigation for Lightbox (Esc, Left arrow, Right arrow)
  useEffect(() => {
    if (!lightboxOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
      if (e.key === 'ArrowLeft' && allImages.length > 1) {
        setLightboxIndex(prev => (prev - 1 + allImages.length) % allImages.length);
      }
      if (e.key === 'ArrowRight' && allImages.length > 1) {
        setLightboxIndex(prev => (prev + 1) % allImages.length);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxOpen, allImages.length]);

  // Helper functions for finding default in-stock variants
  const findFirstAvailableOpt1 = (prod: Product) => {
    if (!prod?.attribute1Options || !Array.isArray(prod.attribute1Options) || prod.attribute1Options.length === 0) return '';
    if (!prod.variantMatrix || !Array.isArray(prod.variantMatrix)) return prod.attribute1Options[0];
    const available = prod.attribute1Options.find(opt => 
      prod.variantMatrix!.some(v => v.option1 === opt && (v.stock === undefined || v.stock > 0))
    );
    return available || prod.attribute1Options[0];
  };

  const findFirstAvailableOpt2 = (prod: Product, opt1: string) => {
    if (!prod?.attribute2Options || !Array.isArray(prod.attribute2Options) || prod.attribute2Options.length === 0) return '';
    if (!prod.variantMatrix || !Array.isArray(prod.variantMatrix)) return prod.attribute2Options[0];
    const available = prod.attribute2Options.find(opt => {
      const match = prod.variantMatrix!.find(v => v.option1 === opt1 && v.option2 === opt);
      return match ? (match.stock === undefined || match.stock > 0) : false;
    });
    return available || prod.attribute2Options[0];
  };

  const findFirstAvailableVariation = (prod: Product) => {
    if (!prod?.variations || !Array.isArray(prod.variations) || prod.variations.length === 0) return '';
    const available = prod.variations.find(v => v.stock === undefined || v.stock > 0);
    return available ? available.name : prod.variations[0].name;
  };

  const [selectedOpt1, setSelectedOpt1] = useState(() => findFirstAvailableOpt1(product));
  const [selectedOpt2, setSelectedOpt2] = useState(() => findFirstAvailableOpt2(product, findFirstAvailableOpt1(product)));

  const defaultVersion = (() => {
    if (!product) return "";
    if (Array.isArray(product.variations) && product.variations.length > 0) {
      return findFirstAvailableVariation(product);
    }
    return Array.isArray(product.versions) && product.versions.length > 0 ? product.versions[0] : "";
  })();
  const [selectedVersion, setSelectedVersion] = useState(defaultVersion);
  const [quantity, setQuantity] = useState(1);

  // Reset selected options, active image, version, and quantity when product changes
  useEffect(() => {
    if (product) {
      setActiveImage(rawUniqueImages[0] || product.image || '');
      const o1 = findFirstAvailableOpt1(product);
      setSelectedOpt1(o1);
      setSelectedOpt2(findFirstAvailableOpt2(product, o1));
      
      const nextDefaultVersion = (() => {
        if (product.variations && Array.isArray(product.variations) && product.variations.length > 0) {
          return findFirstAvailableVariation(product);
        }
        return product.versions && Array.isArray(product.versions) && product.versions.length > 0 ? product.versions[0] : "";
      })();
      setSelectedVersion(nextDefaultVersion);
      setQuantity(1);
    }
  }, [product?.id]);

  // Stock tracking helper functions
  const getMatrixStock = (o1: string, o2?: string) => {
    if (!product || !Array.isArray(product.variantMatrix)) return 0;
    const item = product.variantMatrix.find(
      v => v && v.option1 === o1 && (!o2 || v.option2 === o2)
    );
    return item?.stock !== undefined ? item.stock : 0;
  };

  const getVariationStock = (name: string) => {
    if (!product) return 0;
    if (Array.isArray(product.variations) && product.variations.length > 0) {
      const v = product.variations.find(item => item && item.name === name);
      return v?.stock !== undefined ? v.stock : 0;
    }
    return product.stock !== undefined ? product.stock : 0;
  };

  const isSelectedOutOfStock = (() => {
    if (hasMultiTier) {
      return getMatrixStock(selectedOpt1, selectedOpt2) === 0;
    } else {
      return getVariationStock(selectedVersion) === 0;
    }
  })();

  // Sync / Reset selections on ID change
  React.useEffect(() => {
    if (product) {
      setActiveImage(rawUniqueImages[0] || product.image || '');
      const o1 = findFirstAvailableOpt1(product);
      setSelectedOpt1(o1);
      setSelectedOpt2(findFirstAvailableOpt2(product, o1));
      
      const nextDefault = (() => {
        if (product.variations && Array.isArray(product.variations) && product.variations.length > 0) {
          return findFirstAvailableVariation(product);
        }
        return product.versions && Array.isArray(product.versions) && product.versions.length > 0 ? product.versions[0] : "";
      })();
      setSelectedVersion(nextDefault);
      setQuantity(1);
    }
  }, [id, slug, product?.id]);

  // Auto-resolve Option 2 when Option 1 changes to a combination that might be out of stock
  React.useEffect(() => {
    if (hasMultiTier && product && product.attribute2Name && Array.isArray(product.attribute2Options)) {
      const currentStock = getMatrixStock(selectedOpt1, selectedOpt2);
      if (currentStock === 0) {
        const firstAvailable = product.attribute2Options.find(opt => getMatrixStock(selectedOpt1, opt) > 0);
        if (firstAvailable) {
          setSelectedOpt2(firstAvailable);
        }
      }
    }
  }, [selectedOpt1]);

  const currentStock = hasMultiTier
    ? getMatrixStock(selectedOpt1, selectedOpt2)
    : getVariationStock(selectedVersion);

  useEffect(() => {
    if (quantity > currentStock && currentStock > 0) {
      setQuantity(currentStock);
    } else if (currentStock === 0) {
      setQuantity(1);
    }
  }, [selectedOpt1, selectedOpt2, selectedVersion, currentStock]);

  const plusQuantity = () => {
    if (quantity >= currentStock) {
      alert(`Sản phẩm này chỉ còn tối đa ${currentStock} sản phẩm trong kho!`);
      return;
    }
    setQuantity(prev => prev + 1);
  };
  const minusQuantity = () => setQuantity(prev => Math.max(1, prev - 1));

  // Determine actual selected combination and price
  const currentCombinedVersion = selectedOpt2 ? `${selectedOpt1} - ${selectedOpt2}` : selectedOpt1;
  
  const activeMatrixItem = hasMultiTier && product && Array.isArray(product.variantMatrix)
    ? product.variantMatrix.find(
        v => v && v.option1 === selectedOpt1 && (!product.attribute2Name || v.option2 === selectedOpt2)
      )
    : null;

  const activeVariation = !hasMultiTier && product && Array.isArray(product.variations)
    ? product.variations.find(v => v && v.name === selectedVersion)
    : null;

  const displayedPrice = hasMultiTier
    ? (activeMatrixItem ? activeMatrixItem.price : (product?.price || 0))
    : (activeVariation ? activeVariation.price : (product?.price || 0));

  const displayedPob = hasMultiTier
    ? (activeMatrixItem && activeMatrixItem.pob ? activeMatrixItem.pob : product?.preorderGift)
    : product?.preorderGift;

  const handleAddToCart = () => {
    if (!product || isSelectedOutOfStock) return;
    const finalVer = hasMultiTier ? currentCombinedVersion : selectedVersion;
    addToCart(product, quantity, finalVer);
    setCurrentPage('cart');
  };

  if (!product) {
    if (isLoading || !hasRemoteLoaded || !waitTimedOut) {
      return (
        <div className="space-y-8 max-w-5xl mx-auto py-6">
          <div className="bg-gradient-to-r from-blue-50/80 via-white to-blue-50/80 border border-blue-200/70 rounded-2xl p-6 text-center shadow-xs">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-blue-100 text-blue-600 mb-3 animate-spin">
              <Loader2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-neutral-800">
              Đang tải sản phẩm, vui lòng chờ một chút nhé...
            </h3>
            <p className="text-xs text-neutral-500 mt-1 max-w-md mx-auto">
              Yeng Corner đang đồng bộ dữ liệu mới nhất từ hệ thống cho bạn.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-start">
            <div className="aspect-square bg-white border border-neutral-200 rounded-2xl p-3 animate-pulse">
              <div className="w-full h-full bg-neutral-200 rounded-xl" />
            </div>
            <div className="space-y-6 animate-pulse">
              <div className="h-5 bg-neutral-200 rounded w-1/4" />
              <div className="h-8 bg-neutral-200 rounded w-4/5" />
              <div className="h-6 bg-neutral-200 rounded w-1/3" />
              <div className="h-24 bg-neutral-100 rounded-xl w-full" />
              <div className="h-12 bg-neutral-200 rounded-xl w-full" />
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="py-20 text-center space-y-4 max-w-md mx-auto">
        <HelpCircle className="w-12 h-12 text-neutral-400 mx-auto" />
        <h2 className="text-xl font-display font-bold text-neutral-800">Không tìm thấy sản phẩm</h2>
        <p className="text-neutral-500 text-sm">
          Sản phẩm bạn đang tìm kiếm không tồn tại hoặc đã ngừng kinh doanh.
        </p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold uppercase tracking-wider rounded-xl transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Tải lại trang
          </button>
          <button
            onClick={() => setCurrentPage('shop')}
            className="px-6 py-2.5 bg-neutral-900 text-white text-xs font-bold uppercase tracking-wider rounded-xl hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            Quay lại cửa hàng
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* Back button */}
      <div>
        <button
          onClick={() => setCurrentPage('shop')}
          className="inline-flex items-center space-x-1.5 text-xs font-mono font-bold tracking-widest text-neutral-500 hover:text-black uppercase group"
        >
          <ChevronLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
          <span>Quay lại cửa hàng</span>
        </button>
      </div>

      {/* Main Block split (1/2 - 1/2 Layout) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-start">
        {/* Left: Beautiful media gallery block with Lightbox Zoom capability */}
        <div className="space-y-4">
          <div 
            onClick={() => {
              const currentIdx = allImages.findIndex(img => img === activeImage);
              setLightboxIndex(currentIdx >= 0 ? currentIdx : 0);
              setLightboxOpen(true);
            }}
            className="border border-neutral-200 bg-white rounded-2xl overflow-hidden shadow-sm aspect-square p-3 cursor-zoom-in relative group"
            title="Bấm để xem ảnh kích thước đầy đủ (Full resolution/Zoom)"
          >
            <img 
              src={activeImage || allImages[0] || product.image} 
              alt={product.name} 
              className="w-full h-full object-cover rounded-xl transition-all duration-300 group-hover:scale-[1.02]"
              referrerPolicy="no-referrer"
            />
            <div className="absolute bottom-5 right-5 bg-black/65 text-white px-3 py-1.5 rounded-xl backdrop-blur-md opacity-0 group-hover:opacity-100 transition-all duration-200 flex items-center space-x-1.5 text-xs font-mono border border-white/20 shadow-lg">
              <ZoomIn className="w-4 h-4 text-white" />
              <span>Phóng to ảnh</span>
            </div>
          </div>

          {allImages.length > 1 && (
            <div className="grid grid-cols-4 gap-3">
              {allImages.map((img, i) => {
                const isActive = activeImage === img;
                return (
                  <button
                    key={`${i}-${img.slice(0, 32)}`}
                    type="button"
                    onClick={() => setActiveImage(img)}
                    onDoubleClick={() => {
                      setLightboxIndex(i);
                      setLightboxOpen(true);
                    }}
                    className={`border rounded-lg overflow-hidden aspect-square p-1 bg-white hover:border-blue-500 transition-colors cursor-zoom-in relative group ${
                      isActive ? 'border-blue-500 ring-2 ring-blue-400 scale-[1.02]' : 'border-neutral-200 opacity-80 hover:opacity-100'
                    }`}
                    title="Bấm để chọn, đúp hoặc bấm ảnh chính để phóng to"
                  >
                    <img src={img} className="w-full h-full object-cover rounded" alt={`Thumbnail ${i + 1}`} referrerPolicy="no-referrer" />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Rich configurator and settings */}
        <div className="space-y-6">
          <div className="space-y-3">
            <div className="flex items-center space-x-2">
              {product.tag && product.tag.trim() !== "" && (
                <span className={`px-2.5 py-1 text-[10px] font-mono tracking-wider font-semibold rounded uppercase border ${getBadgeStyles(product.tag)}`}>
                  {product.tag}
                </span>
              )}
              <span className="text-[10px] font-mono tracking-widest text-neutral-400 bg-neutral-100 border border-neutral-200/60 px-2 py-0.5 rounded uppercase">
                {product.category}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-display font-bold text-neutral-900 tracking-tight leading-tight">
              {product.name}
            </h1>

            <div className="text-2xl font-mono font-bold text-black pt-1">
              {displayedPrice.toLocaleString('vi-VN')} <span className="text-sm font-sans tracking-normal">VND</span>
            </div>
            {product.shippingFeeIncluded && (
              <p className="text-[11px] text-neutral-500 font-sans italic mt-1 bg-neutral-100/60 inline-block px-2 py-0.5 rounded border border-neutral-200">
                📌 {product.shippingFeeIncluded}
              </p>
            )}
          </div>

          {/* Quick highlighting block info - Replace with Hạn order, Ngày phát hành, Quà tặng Pre-order */}
          <div className="bg-[#f8ffff] border border-blue-200/60 rounded-xl p-5 space-y-4 shadow-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="flex items-center space-x-2.5">
                <div className="p-2 bg-blue-50 text-blue-600 rounded-lg shrink-0">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-mono tracking-wider text-neutral-400 uppercase block font-semibold">HẠN ORDER</span>
                  <span className="text-xs font-semibold text-neutral-800 font-sans">
                    {product.orderDeadline || "(Chưa cập nhật)"}
                  </span>
                </div>
              </div>

              <div className="flex items-center space-x-2.5">
                <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg shrink-0">
                  <CalendarDays className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-mono tracking-wider text-neutral-400 uppercase block font-semibold">PHÁT HÀNH</span>
                  <span className="text-xs font-semibold text-neutral-800 font-sans">
                    {product.releaseDate || "(Chưa cập nhật)"}
                  </span>
                </div>
              </div>

              <div className="flex items-center space-x-2.5">
                <div className={`p-2 rounded-lg shrink-0 ${currentStock === 0 ? 'bg-rose-50 text-rose-600' : 'bg-[#E8F0FE] text-[#1A73E8]'}`}>
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-mono tracking-wider text-neutral-400 uppercase block font-semibold">TỒN KHO</span>
                  <span className={`text-xs font-semibold font-sans ${currentStock === 0 ? 'text-rose-600' : 'text-neutral-800'}`}>
                    {currentStock === 0 ? 'Hết hàng' : `${currentStock} sản phẩm`}
                  </span>
                </div>
              </div>
            </div>

            {displayedPob && displayedPob.trim() !== "" && (
              <div className="border-t border-dashed border-neutral-200 pt-3 flex items-start space-x-2">
                <div className="mt-0.5 text-amber-500 font-bold text-sm">🎁</div>
                <div>
                  <span className="text-[11px] font-semibold text-neutral-800 font-sans">
                    Quà tặng Pre-order (POB):{" "}
                    <span className="font-normal text-neutral-600">
                      {displayedPob}
                    </span>
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Option Variant/Size select */}
          {hasMultiTier ? (
            <div className="space-y-4 border border-neutral-200 rounded-xl p-4 bg-white shadow-sm">
              <div className="space-y-3.5">
                {/* Attribute 1 selection block */}
                {product.attribute1Name && product.attribute1Options && product.attribute1Options.length > 0 && (
                  <div className="space-y-2">
                    <label className="block text-xs font-mono font-bold tracking-wider text-neutral-500 uppercase text-blue-900 font-bold">
                      ⚙️ {product.attribute1Name.toUpperCase()}:
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {product.attribute1Options.map((opt) => {
                        const isSelected = selectedOpt1 === opt;
                        const stockVal = getMatrixStock(opt, product.attribute2Name ? selectedOpt2 : undefined);
                        const isOutOfStock = stockVal === 0;
                        return (
                          <button
                            key={opt}
                            type="button"
                            disabled={isOutOfStock}
                            onClick={() => setSelectedOpt1(opt)}
                            className={`px-3 py-1.5 text-xs rounded-lg border font-medium transition-all ${
                              isOutOfStock
                                ? 'bg-neutral-100 text-neutral-400 border-neutral-200 cursor-not-allowed line-through'
                                : isSelected
                                ? 'border-blue-500 bg-blue-50/50 text-blue-900 ring-2 ring-blue-400 font-bold'
                                : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-400'
                            }`}
                          >
                            {opt} {isOutOfStock && '(Hết hàng)'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Attribute 2 selection block */}
                {product.attribute2Name && product.attribute2Options && product.attribute2Options.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-neutral-100">
                    <label className="block text-xs font-mono font-bold tracking-wider text-neutral-500 uppercase text-blue-900 font-bold">
                      ⚙️ {product.attribute2Name.toUpperCase()}:
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {product.attribute2Options.map((opt) => {
                        const isSelected = selectedOpt2 === opt;
                        const stockVal = getMatrixStock(selectedOpt1, opt);
                        const isOutOfStock = stockVal === 0;
                        return (
                          <button
                            key={opt}
                            type="button"
                            disabled={isOutOfStock}
                            onClick={() => setSelectedOpt2(opt)}
                            className={`px-3 py-1.5 text-xs rounded-lg border font-medium transition-all ${
                              isOutOfStock
                                ? 'bg-neutral-100 text-neutral-400 border-neutral-200 cursor-not-allowed line-through'
                                : isSelected
                                ? 'border-blue-500 bg-blue-50/50 text-blue-900 ring-2 ring-blue-400 font-bold'
                                : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-400'
                            }`}
                          >
                            {opt} {isOutOfStock && '(Hết hàng)'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            (product.variationName && ((Array.isArray(product.variations) && product.variations.length > 0) || (Array.isArray(product.versions) && product.versions.length > 0))) && (
              <div className="space-y-2.5">
                <label className="block text-xs font-mono font-bold tracking-wider text-neutral-500 uppercase">
                  ⚙️ PHÂN LOẠI ({product.variationName || "VERSION / SIZE"}):
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {Array.isArray(product.variations) && product.variations.length > 0 ? (
                    product.variations.map((v) => {
                      const isSelected = selectedVersion === v.name;
                      const isOutOfStock = v.stock === 0;
                      return (
                        <button
                          key={v.name}
                          type="button"
                          disabled={isOutOfStock}
                          onClick={() => setSelectedVersion(v.name)}
                          className={`w-full text-left p-3.5 rounded-lg border text-xs font-display transition-all ${
                            isOutOfStock
                              ? 'bg-neutral-50 border-neutral-200 text-neutral-400 cursor-not-allowed line-through'
                              : isSelected 
                              ? 'border-blue-400 bg-blue-50/25 font-semibold text-blue-900' 
                              : 'border-neutral-200 bg-white hover:border-neutral-400'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span>
                              {v.name} - <span className="font-mono font-bold text-neutral-800">{v.price.toLocaleString('vi-VN')} VND</span>
                              {isOutOfStock && <span className="text-rose-600 font-bold ml-2">(Hết hàng)</span>}
                            </span>
                            {isSelected && <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />}
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    Array.isArray(product.versions) && product.versions.map((ver) => {
                      const isSelected = selectedVersion === ver;
                      const isOutOfStock = product.stock === 0;
                      return (
                        <button
                          key={ver}
                          type="button"
                          disabled={isOutOfStock}
                          onClick={() => setSelectedVersion(ver)}
                          className={`w-full text-left p-3.5 rounded-lg border text-xs font-display transition-all ${
                            isOutOfStock
                              ? 'bg-neutral-50 border-neutral-200 text-neutral-400 cursor-not-allowed line-through'
                              : isSelected 
                              ? 'border-blue-400 bg-blue-50/25 font-semibold text-blue-900' 
                              : 'border-neutral-200 bg-white hover:border-neutral-400'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span>
                              {ver}
                              {isOutOfStock && <span className="text-rose-600 font-bold ml-2">(Hết hàng)</span>}
                            </span>
                            {isSelected && <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
                {activeVariation && activeVariation.description && (
                  <div className="mt-2.5 p-3 rounded-lg bg-emerald-50/10 border border-emerald-100 text-xs text-neutral-600 leading-relaxed font-sans">
                    <span className="font-bold text-emerald-800 block mb-1">ℹ️ Chi tiết {product.variationName || "phân loại"} {activeVariation.name}:</span>
                    {activeVariation.description}
                  </div>
                )}
              </div>
            )
          )}

          {/* Quantity numeric adjuster */}
          <div className="space-y-2.5">
            <label className="block text-xs font-mono font-bold tracking-wider text-neutral-500 uppercase">
              SỐ LƯỢNG:
            </label>
            <div className="flex items-center space-x-3">
              <div className="flex items-center border border-neutral-300 rounded-lg bg-neutral-50">
                <button
                  type="button"
                  onClick={minusQuantity}
                  className="px-3.5 py-2 text-neutral-600 hover:text-black font-semibold transition-colors border-r border-neutral-300"
                >
                  -
                </button>
                <input 
                  type="number"
                  min="1"
                  value={quantity}
                  onChange={(e) => {
                    const val = parseInt(e.target.value) || 1;
                    if (val > currentStock) {
                      alert(`Sản phẩm này chỉ còn tối đa ${currentStock} sản phẩm trong kho!`);
                      setQuantity(currentStock);
                    } else {
                      setQuantity(Math.max(1, val));
                    }
                  }}
                  className="w-14 text-center font-mono font-medium text-sm border-0 focus:outline-none focus:ring-0 bg-transparent text-neutral-800"
                />
                <button
                  type="button"
                  onClick={plusQuantity}
                  className="px-3.5 py-2 text-neutral-600 hover:text-black font-semibold transition-colors border-l border-neutral-300"
                >
                  +
                </button>
              </div>
            </div>
          </div>

           {/* Big CTA buy button */}
          <div className="pt-4">
            <button
               onClick={handleAddToCart}
               disabled={isSelectedOutOfStock}
              className={`w-full py-4 px-6 border font-display font-bold text-sm tracking-widest uppercase rounded-xl shadow-md transition-all flex items-center justify-center space-x-3 ${
                isSelectedOutOfStock
                  ? 'bg-neutral-100 border-neutral-200 text-neutral-400 cursor-not-allowed shadow-none'
                  : 'bg-[#E8F0FE] hover:bg-[#D2E3FC] border-[#E8F0FE] text-[#1A73E8] hover:translate-y-[-1px] active:translate-y-0'
              }`}
            >
              <ShoppingBag className={`w-4 h-4 ${isSelectedOutOfStock ? 'text-neutral-400' : 'text-[#1A73E8]'}`} />
              <span>{isSelectedOutOfStock ? 'HẾT HÀNG (OUT OF STOCK)' : 'THÊM HÀNG VÀO GIỎ'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Complete detailed text descriptives */}
      <div className="border-t border-neutral-200 pt-10 space-y-6">
        {/* NOTICE box */}
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-neutral-700 leading-relaxed font-sans shadow-sm">
          <p className="font-bold text-amber-900 flex items-center space-x-1.5 mb-1 text-[13px]">
            <span>⚠️</span>
            <span>THÔNG BÁO (NOTICE)</span>
          </p>
          <p className="font-medium">
            * Hộp ngoài (Outbox) được thiết kế để chống sốc và bảo vệ sản phẩm, vì vậy các vết trầy xước, nếp nhăn, biến màu, v.v. có thể xảy ra trong quá trình đóng gói/vận chuyển và không phải là lý do để đổi trả hàng.
          </p>
        </div>

        <h3 className="text-lg font-display font-bold text-neutral-900 tracking-tight flex items-center space-x-2">
          <CheckCircle2 className="w-5 h-5 text-neutral-850" />
          <span>MÔ TẢ SẢN PHẨM</span>
        </h3>

        <p className="text-sm text-neutral-600 leading-relaxed font-sans whitespace-pre-line max-w-4xl bg-white p-6 rounded-xl border border-neutral-200/80 shadow-sm">
          {product.detailedDesc || "Không có thông tin mô tả phụ thêm cho sản phẩm này. Hãy liên hệ với trực tiếp với shop để được giải đáp thắc mắc của bạn."}
        </p>
      </div>

      {/* Full Resolution Image Lightbox Modal */}
      {lightboxOpen && (
        <div 
          className="fixed inset-0 z-[9999] bg-black/92 backdrop-blur-md flex items-center justify-center p-4 select-none animate-fade-in"
          onClick={() => setLightboxOpen(false)}
        >
          {/* Close button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxOpen(false);
            }}
            className="absolute top-4 right-4 sm:top-6 sm:right-6 text-white/80 hover:text-white bg-white/10 hover:bg-white/20 p-2.5 rounded-full border border-white/20 transition-all z-20 shadow-lg"
            title="Đóng (Esc)"
          >
            <X className="w-6 h-6" />
          </button>

          {/* Prev button */}
          {allImages.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIndex(prev => (prev - 1 + allImages.length) % allImages.length);
              }}
              className="absolute left-3 sm:left-6 text-white/80 hover:text-white bg-black/60 hover:bg-black/90 p-3 rounded-full border border-white/20 transition-all z-20 shadow-xl hover:scale-110 active:scale-95"
              title="Ảnh trước (Mũi tên trái)"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}

          {/* Main Fullscreen Image Container */}
          <div 
            className="relative max-w-5xl max-h-[90vh] flex flex-col items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={allImages[lightboxIndex] || product.image}
              alt={`${product.name} - ${lightboxIndex + 1}`}
              className="max-w-full max-h-[80vh] object-contain rounded-lg shadow-2xl transition-all duration-200"
              referrerPolicy="no-referrer"
            />
            
            {/* Image Counter & Caption */}
            <div className="mt-3 text-center space-y-1">
              <p className="text-white font-medium text-sm drop-shadow">{product.name}</p>
              {allImages.length > 1 && (
                <p className="text-white/60 font-mono text-xs">
                  {lightboxIndex + 1} / {allImages.length} (Dùng phím mũi tên Trái/Phải để chuyển)
                </p>
              )}
            </div>
          </div>

          {/* Next button */}
          {allImages.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIndex(prev => (prev + 1) % allImages.length);
              }}
              className="absolute right-3 sm:right-6 text-white/80 hover:text-white bg-black/60 hover:bg-black/90 p-3 rounded-full border border-white/20 transition-all z-20 shadow-xl hover:scale-110 active:scale-95"
              title="Ảnh tiếp theo (Mũi tên phải)"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function getBadgeStyles(tag?: string) {
  if (!tag) {
    return 'bg-neutral-50 text-neutral-700 border-neutral-200';
  }
  switch (tag.toLowerCase()) {
    case 'sẵn hàng':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'pre-order':
      return 'bg-[#E8F0FE] text-[#1A73E8] border-[#1A73E8]/20';
    case 'order web':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    default:
      return 'bg-neutral-50 text-neutral-700 border-neutral-200';
  }
}
