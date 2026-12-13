import { formatMoney, formatMoneyRange } from "../lib/money";
import { useState } from "react";
import {
  useParams,
  Link,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useBusinessDetail } from "../features/businesses/queries";
import { useDeleteBusiness } from "../features/businesses/mutations";
import { useCreateBusinessReview } from "../features/reviews/mutations";
import { useAuth } from "../context/AuthContext";

interface MenuItem {
  id: number;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  category: string | null;
  isAvailable: boolean;
}

interface Review {
  id: number;
  rating: number | null;
  content: string | null;
  date: string;
  user: { id: number; name: string } | null;
}

interface BusinessData {
  id: number;
  name: string;
  description: string | null;
  categories: { id: number; name: string }[];
  hours: Record<string, { open: string | null; close: string | null }>;
  priceRange: { min: number; max: number } | null;
  media: { cover: string | null; gallery: string[] };
  menuItems: MenuItem[];
  reviews: Review[];
  reviewCount: number;
  location: {
    lat: number | null;
    lng: number | null;
    address: string;
    houseNumber: string | null;
    street: string | null;
    brgy: string | null;
    city: string | null;
  };
  rating: number | null;
  status: boolean;
  owner: { id: number; name: string; email: string } | null;
}

const DAYS_ORDER = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];

export default function BusinessDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const isReadOnlyView = searchParams.get("readonly") === "1";
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"menu" | "gallery" | "reviews">(
    "menu",
  );

  // Review form state
  const [reviewRating, setReviewRating] = useState<number>(0);
  const [reviewContent, setReviewContent] = useState<string>("");
  const [reviewError, setReviewError] = useState<string>("");
  const [reviewSuccess, setReviewSuccess] = useState<string>("");

  // Use TanStack Query for fetching business
  const {
    data: business,
    isLoading: loading,
    isError,
    error: queryError,
  } = useBusinessDetail(id);

  const error = isError ? queryError?.message || "Business not found" : null;

  // Use TanStack Query mutation for deletion
  const deleteBusinessMutation = useDeleteBusiness();

  // Use TanStack Query mutation for creating reviews
  const createReviewMutation = useCreateBusinessReview();

  const formatTime = (time: string | null) => {
    if (!time) return "Closed";
    const [h, m] = time.split(":");
    let hour = parseInt(h);
    const ampm = hour >= 12 ? "PM" : "AM";
    hour = hour % 12 || 12;
    return `${hour}:${m} ${ampm}`;
  };

  const handleDelete = async () => {
    if (!confirm("Are you sure you want to delete this business?")) return;

    deleteBusinessMutation.mutate(id!, {
      onSuccess: () => {
        navigate("/businesses");
      },
      onError: (err) => {
        console.error("Delete error:", err);
        alert("Failed to delete business");
      },
    });
  };

  const formatCategoryName = (name: string) => {
    return name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError("");
    setReviewSuccess("");

    if (reviewRating === 0) {
      setReviewError("Please select a rating");
      return;
    }

    if (!reviewContent.trim()) {
      setReviewError("Please enter a review");
      return;
    }

    try {
      await createReviewMutation.mutateAsync({
        businessId: parseInt(id!, 10),
        data: {
          rating: reviewRating,
          content: reviewContent.trim(),
        },
      });
      setReviewSuccess("Review submitted successfully!");
      setReviewRating(0);
      setReviewContent("");
      // Clear success message after 3 seconds
      setTimeout(() => setReviewSuccess(""), 3000);
    } catch (err: unknown) {
      const errorMessage =
        err instanceof Error ? err.message : "Failed to submit review";
      setReviewError(errorMessage);
    }
  };

  const StarRatingInput = ({
    rating,
    onRatingChange,
  }: {
    rating: number;
    onRatingChange: (rating: number) => void;
  }) => {
    const [hoverRating, setHoverRating] = useState(0);

    return (
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            onClick={() => onRatingChange(star)}
            onMouseEnter={() => setHoverRating(star)}
            onMouseLeave={() => setHoverRating(0)}
            className="p-0.5 transition-transform hover:scale-110"
          >
            <svg
              className={`h-8 w-8 ${
                star <= (hoverRating || rating)
                  ? "text-yellow-400"
                  : "text-gray-300"
              }`}
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
            </svg>
          </button>
        ))}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-red mx-auto mb-4" />
          <p className="text-gray-600">Loading business...</p>
        </div>
      </div>
    );
  }

  if (error || !business) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <h1 className="text-4xl font-bold text-gray-900 mb-4">
            Business Not Found
          </h1>
          <p className="text-gray-600 mb-8">
            The business you're looking for doesn't exist.
          </p>
          <Link to="/businesses" className="btn-primary">
            Back to Businesses
          </Link>
        </div>
      </div>
    );
  }

  const coverImage =
    business.media?.cover ||
    "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=1200&q=75";

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Section */}
      <div className="relative h-[50vh] min-h-[400px]">
        <img
          src={coverImage}
          alt={business.name}
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent" />
        <div className="absolute inset-0 flex items-end">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pb-12 w-full">
            {/* Category Badges */}
            <div className="flex flex-wrap gap-2 mb-4">
              {business.categories.map((cat) => (
                <span
                  key={cat.id}
                  className="inline-block bg-primary-red text-white px-3 py-1 rounded-full text-sm font-medium"
                >
                  {formatCategoryName(cat.name)}
                </span>
              ))}
            </div>

            <h1 className="text-4xl md:text-5xl font-bold text-white mb-4">
              {business.name}
            </h1>

            {/* Meta Info */}
            <div className="flex flex-wrap items-center gap-4 text-white/90">
              {business.rating !== null && (
                <div className="flex items-center gap-1">
                  <svg
                    className="h-5 w-5 text-yellow-400"
                    fill="currentColor"
                    viewBox="0 0 20 20"
                  >
                    <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                  </svg>
                  <span className="font-semibold">
                    {business.rating.toFixed(1)}
                  </span>
                  <span className="text-white/70">
                    ({business.reviewCount} reviews)
                  </span>
                </div>
              )}
              {business.priceRange && (
                <span>
                  {formatMoneyRange(business.priceRange.min, business.priceRange.max)}
                </span>
              )}
              {business.location.address && (
                <span className="flex items-center gap-1">
                  <svg
                    className="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"
                    />
                  </svg>
                  {business.location.address}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Bar */}
      <div className="sticky top-0 bg-white border-b border-gray-200 z-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between py-4">
            <Link
              to="/businesses"
              className="inline-flex items-center text-primary-red hover:text-primary-red-dark transition-colors"
            >
              <svg
                className="w-5 h-5 mr-2"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 19l-7-7 7-7"
                />
              </svg>
              Back to Businesses
            </Link>

            {!isReadOnlyView && (
              <div className="flex gap-3">
                <Link
                  to={`/businesses/${id}/edit`}
                  className="inline-flex items-center px-4 py-2 bg-primary-red text-white rounded-lg hover:bg-primary-red-dark transition-colors text-sm font-medium"
                >
                  <svg
                    className="w-4 h-4 mr-2"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                    />
                  </svg>
                  Edit
                </Link>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleteBusinessMutation.isPending}
                  className="inline-flex items-center px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors text-sm font-medium disabled:opacity-50"
                >
                  <svg
                    className="w-4 h-4 mr-2"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                    />
                  </svg>
                  {deleteBusinessMutation.isPending ? "Deleting..." : "Delete"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-8">
            {/* Description */}
            {business.description && (
              <div className="bg-white rounded-2xl border border-gray-200 p-8 shadow-sm">
                <h2 className="text-2xl font-bold text-gray-900 mb-4">About</h2>
                <p className="text-gray-600 leading-relaxed text-lg">
                  {business.description}
                </p>
              </div>
            )}

            {/* Tabs */}
            <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
              <div className="flex border-b border-gray-200">
                <button
                  type="button"
                  onClick={() => setActiveTab("menu")}
                  className={`flex-1 py-4 px-6 text-sm font-medium transition-colors ${
                    activeTab === "menu"
                      ? "text-primary-red border-b-2 border-primary-red"
                      : "text-gray-500 hover:text-gray-700"
                  }`}
                >
                  Menu ({business.menuItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("gallery")}
                  className={`flex-1 py-4 px-6 text-sm font-medium transition-colors ${
                    activeTab === "gallery"
                      ? "text-primary-red border-b-2 border-primary-red"
                      : "text-gray-500 hover:text-gray-700"
                  }`}
                >
                  Gallery ({business.media.gallery.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("reviews")}
                  className={`flex-1 py-4 px-6 text-sm font-medium transition-colors ${
                    activeTab === "reviews"
                      ? "text-primary-red border-b-2 border-primary-red"
                      : "text-gray-500 hover:text-gray-700"
                  }`}
                >
                  Reviews ({business.reviewCount})
                </button>
              </div>

              <div className="p-6">
                {/* Menu Tab */}
                {activeTab === "menu" && (
                  <div>
                    {business.menuItems.length === 0 ? (
                      <p className="text-gray-500 text-center py-8">
                        No menu items available
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {business.menuItems.map((item) => (
                          <div
                            key={item.id}
                            className="flex gap-4 p-4 border border-gray-100 rounded-lg hover:border-primary-red/20 transition-colors"
                          >
                            {item.imageUrl && (
                              <img
                                src={item.imageUrl}
                                alt={item.name}
                                className="w-20 h-20 object-cover rounded-lg flex-shrink-0"
                              />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-start justify-between gap-2">
                                <h4 className="font-medium text-gray-900">
                                  {item.name}
                                </h4>
                                <span className="text-primary-red font-semibold whitespace-nowrap">
                                  {formatMoney(item.price, { cents: true })}
                                </span>
                              </div>
                              {item.description && (
                                <p className="text-sm text-gray-500 mt-1 line-clamp-2">
                                  {item.description}
                                </p>
                              )}
                              {item.category && (
                                <span className="inline-block text-xs text-gray-400 mt-2">
                                  {item.category}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Gallery Tab */}
                {activeTab === "gallery" && (
                  <div>
                    {business.media.gallery.length === 0 ? (
                      <p className="text-gray-500 text-center py-8">
                        No photos available
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                        {business.media.gallery.map((url, index) => (
                          <button
                            key={index}
                            type="button"
                            onClick={() => setLightboxImage(url)}
                            className="aspect-square overflow-hidden rounded-lg hover:opacity-90 transition-opacity"
                          >
                            <img
                              src={url}
                              alt={`Gallery ${index + 1}`}
                              className="w-full h-full object-cover"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Reviews Tab */}
                {activeTab === "reviews" && (
                  <div>
                    {/* Review Form - Only for authenticated users */}
                    {user ? (
                      <div className="mb-6 pb-6 border-b border-gray-200">
                        <h3 className="text-lg font-semibold text-gray-900 mb-4">
                          Write a Review
                        </h3>
                        <form
                          onSubmit={handleReviewSubmit}
                          className="space-y-4"
                        >
                          {/* Star Rating Input */}
                          <div>
                            <label className="block text-sm font-medium text-gray-700 mb-2">
                              Your Rating
                            </label>
                            <StarRatingInput
                              rating={reviewRating}
                              onRatingChange={setReviewRating}
                            />
                          </div>

                          {/* Review Content */}
                          <div>
                            <label
                              htmlFor="reviewContent"
                              className="block text-sm font-medium text-gray-700 mb-2"
                            >
                              Your Review
                            </label>
                            <textarea
                              id="reviewContent"
                              value={reviewContent}
                              onChange={(e) => setReviewContent(e.target.value)}
                              rows={4}
                              placeholder="Share your experience with this business..."
                              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-red focus:border-transparent resize-none"
                            />
                          </div>

                          {/* Error/Success Messages */}
                          {reviewError && (
                            <p className="text-red-600 text-sm">
                              {reviewError}
                            </p>
                          )}
                          {reviewSuccess && (
                            <p className="text-green-600 text-sm">
                              {reviewSuccess}
                            </p>
                          )}

                          {/* Submit Button */}
                          <button
                            type="submit"
                            disabled={createReviewMutation.isPending}
                            className="inline-flex items-center px-6 py-3 bg-primary-red text-white font-medium rounded-lg hover:bg-primary-red-dark transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {createReviewMutation.isPending ? (
                              <>
                                <div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                                Submitting...
                              </>
                            ) : (
                              "Submit Review"
                            )}
                          </button>
                        </form>
                      </div>
                    ) : (
                      <div className="mb-6 pb-6 border-b border-gray-200 bg-gray-50 rounded-lg p-4">
                        <p className="text-gray-600 text-center">
                          <Link
                            to="/"
                            className="text-primary-red hover:underline font-medium"
                          >
                            Sign in
                          </Link>{" "}
                          to write a review
                        </p>
                      </div>
                    )}

                    {/* Existing Reviews */}
                    {business.reviews.length === 0 ? (
                      <p className="text-gray-500 text-center py-8">
                        No reviews yet. Be the first to review!
                      </p>
                    ) : (
                      <div className="space-y-4">
                        {business.reviews.map((review) => (
                          <div
                            key={review.id}
                            className="border-b border-gray-100 pb-4 last:border-0"
                          >
                            <div className="flex items-center gap-3 mb-2">
                              <div className="w-10 h-10 bg-gray-200 rounded-full flex items-center justify-center">
                                <span className="text-sm font-medium text-gray-600">
                                  {review.user?.name.charAt(0) || "?"}
                                </span>
                              </div>
                              <div>
                                <p className="font-medium text-gray-900">
                                  {review.user?.name || "Anonymous"}
                                </p>
                                <div className="flex items-center gap-2 text-sm text-gray-500">
                                  {review.rating && (
                                    <span className="flex items-center gap-1">
                                      <svg
                                        className="h-4 w-4 text-yellow-400"
                                        fill="currentColor"
                                        viewBox="0 0 20 20"
                                      >
                                        <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                                      </svg>
                                      {review.rating}
                                    </span>
                                  )}
                                  <span>
                                    {new Date(review.date).toLocaleDateString()}
                                  </span>
                                </div>
                              </div>
                            </div>
                            {review.content && (
                              <p className="text-gray-600 ml-13">
                                {review.content}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            {/* Hours */}
            <div className="bg-white rounded-2xl border border-gray-200 p-8 shadow-sm">
              <h3 className="text-xl font-bold text-gray-900 mb-6">
                Operating Hours
              </h3>
              <div className="space-y-3">
                {DAYS_ORDER.map((day) => {
                  const hours = business.hours[day];
                  const isOpen = hours?.open && hours?.close;
                  const today = new Date()
                    .toLocaleDateString("en-US", { weekday: "long" })
                    .toLowerCase();
                  const isToday = day === today;

                  return (
                    <div
                      key={day}
                      className={`flex justify-between text-sm ${
                        isToday
                          ? "font-medium text-primary-red"
                          : "text-gray-600"
                      }`}
                    >
                      <span className="capitalize">{day}</span>
                      <span>
                        {isOpen
                          ? `${formatTime(hours.open)} - ${formatTime(
                              hours.close,
                            )}`
                          : "Closed"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Location */}
            <div className="bg-white rounded-2xl border border-gray-200 p-8 shadow-sm">
              <h3 className="text-xl font-bold text-gray-900 mb-6">Location</h3>
              <p className="text-gray-600 text-base">
                {business.location.address}
              </p>
              {business.location.lat && business.location.lng && (
                <a
                  href={`https://www.google.com/maps?q=${business.location.lat},${business.location.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-6 inline-flex items-center justify-center w-full px-4 py-2 border border-primary-red text-primary-red hover:bg-primary-red hover:text-white rounded-lg transition-colors text-sm font-medium"
                >
                  <svg
                    className="w-4 h-4 mr-2"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
                    />
                  </svg>
                  Open in Google Maps
                </a>
              )}
            </div>

            {/* Owner Info */}
            {business.owner && (
              <div className="bg-white rounded-2xl border border-gray-200 p-8 shadow-sm">
                <h3 className="text-xl font-bold text-gray-900 mb-6">Owner</h3>
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 bg-gray-100 rounded-full flex items-center justify-center">
                    <span className="text-gray-700 font-bold text-lg">
                      {business.owner.name.charAt(0)}
                    </span>
                  </div>
                  <div>
                    <p className="font-semibold text-gray-900 text-base">
                      {business.owner.name}
                    </p>
                    <p className="text-sm text-gray-500 mt-0.5">
                      {business.owner.email}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            className="absolute top-4 right-4 text-white hover:text-gray-300"
            onClick={() => setLightboxImage(null)}
          >
            <svg
              className="w-8 h-8"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
          <img
            src={lightboxImage}
            alt="Full size"
            className="max-w-full max-h-[90vh] object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
