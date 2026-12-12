import { prisma, executeWithRetry, handlePrismaError } from "../../../lib/prismaHelpers.js";
import { parsePagination, buildPaginationMeta } from "../../../lib/prismaHelpers.js";
import { Request, Response } from "express";
import { formatBusinessListItemDetailed, publicBusinessStatus, categoryLinks } from "../../../services/businessService.js";
import { category as mainCategories, type Prisma } from '@prisma/client';

/**
 * Get businesses with filters and pagination.
 * Price filtering uses business.min_price and business.max_price directly.
 */
export async function get_businesses(req: Request, res: Response) {
  try {
    const {
      category,
      minPrice,
      maxPrice,
      search,
      status,
    } = req.query;

    const { page, pageSize, skip, take } = parsePagination(req.query as Record<string, string>);

    const where: Prisma.businessWhereInput = {
      status: status === 'APPROVED' || status === 'LGU_REGISTERED' ? status : publicBusinessStatus,
    };

    // Search by name or description
    if (search) {
      where.OR = [
        { name: { contains: search as string, mode: 'insensitive' } },
        { description: { contains: search as string, mode: 'insensitive' } },
        { city: { contains: search as string, mode: 'insensitive' } },
      ];
    }

    // Support the IDs from /categories as well as main-category filters.
    if (typeof category === 'string' && category) {
      const main = Object.values(mainCategories).find(value => value === category);
      const id = Number(category);
      const subcategory: Prisma.subcategoryWhereInput = main
        ? { main_category: main }
        : Number.isInteger(id) && id > 0 && id <= 2147483647
          ? { subcategory_id: id }
          : { subcategory_name: { equals: category, mode: 'insensitive' } };
      where.business_category = { some: { subcategory } };
    }

    // Filter by price range using business fields directly
    // A business matches if its price range overlaps with the filter range
    if (minPrice) {
      // Business max_price must be >= filter minPrice
      where.max_price = { gte: parseInt(minPrice as string, 10) };
    }
    if (maxPrice) {
      // Business min_price must be <= filter maxPrice
      where.min_price = { lte: parseInt(maxPrice as string, 10) };
    }

    const [businesses, total] = await executeWithRetry(() =>
      Promise.all([
        prisma.business.findMany({
          where,
          include: {
            business_category: categoryLinks,
            business_hours: true,
            user: {
              select: {
                user_id: true,
                first_name: true,
                last_name: true
              }
            }
          },
          skip,
          take,
          orderBy: [{ rating: 'desc' }, { name: 'asc' }]
        }),
        prisma.business.count({ where })
      ])
    );

    // Normalize response using centralized formatter
    // Price range is now read directly from business fields
    const items = businesses.map(b => formatBusinessListItemDetailed(b));

    res.status(200).json({
      items,
      ...buildPaginationMeta(total, page, pageSize)
    });
  } catch (error) {
    console.error("Error fetching businesses:", error);
    return handlePrismaError(error, res, 'Fetching businesses');
  }
}

/**
 * Get distinct categories for filter dropdown
 */
export async function getCategories(req: Request, res: Response) {
  try {
    const categories = await executeWithRetry(() =>
      prisma.business_category.findMany({
        where: { business: { status: publicBusinessStatus } },
        distinct: ['subcategory_id'],
        select: { subcategory_id: true }
      })
    );

    res.json({
      categories: categories.map(c => c.subcategory_id).filter(Boolean),
    });
  } catch (error) {
    console.error("Error fetching categories:", error);
    return handlePrismaError(error, res, 'Fetching categories');
  }
}
