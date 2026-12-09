import { catalog, toDto } from "../catalog.js";
import { ApiError } from "../errors.js";

export const listCategories = (req, res) => {
  res.json({ data: catalog().categories });
};

export const getCategory = (req, res) => {
  const category = catalog().categories.find((c) => c.id === req.params.id);
  if (!category) throw new ApiError(404, "Category not found", "CATEGORY_NOT_FOUND");
  res.json({ data: category });
};

export const listImages = (req, res) => {
  const { category } = req.query;
  if (category && !catalog().categories.some((c) => c.id === category)) {
    throw new ApiError(404, "Category not found", "CATEGORY_NOT_FOUND");
  }

  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 20);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new ApiError(400, "page must be >= 1 and limit must be 1-50", "VALIDATION_ERROR");
  }

  const all = catalog().templates.filter((t) => !category || t.category === category);
  const totalPages = Math.max(1, Math.ceil(all.length / limit));
  const items = all.slice((page - 1) * limit, page * limit).map((t) => toDto(t, req));

  res.json({
    data: items,
    pagination: {
      currentPage: page,
      limit,
      totalCount: all.length,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      nextPage: page < totalPages ? page + 1 : null,
      prevPage: page > 1 ? page - 1 : null,
    },
  });
};

export const getImage = (req, res) => {
  const template = catalog().templates.find((t) => t.id === req.params.id);
  if (!template) throw new ApiError(404, "Image not found", "IMAGE_NOT_FOUND");
  res.json({ data: toDto(template, req) });
};
