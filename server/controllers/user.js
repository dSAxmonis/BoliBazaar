const prisma = require("../config/prismaClient");
const { uploadToCloudinary } = require("../utils/cloudinaryUpload");

// Update user's name and/or profile picture
exports.updateProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const { firstName, lastName } = req.body;

        const updateData = {};
        if (firstName) updateData.firstName = firstName;
        if (lastName) updateData.lastName = lastName;

        if (req.file) {
            try {
                const imageData = await uploadToCloudinary(req.file);
                updateData.imageUrl = imageData.url;
                updateData.imagePublicId = imageData.public_id;
            } catch (error) {
                return res.status(500).json({
                    success: false,
                    message: "Failed to upload image to Cloudinary"
                });
            }
        }

        const user = await prisma.user.update({
            where: { id: userId },
            data: updateData
        });

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found",
            });
        }

        return res.status(200).json({
            success: true,
            message: "Profile updated successfully",
            user: {
                _id: user.id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                image: { url: user.imageUrl, public_id: user.imagePublicId },
                role: user.role,
                createdAt: user.createdAt,
            },
        });
    } catch (error) {
        console.error("Error updating profile:", error);
        return res.status(500).json({
            success: false,
            message: "Internal Server Error",
            error: error.message,
        });
    }
};

exports.topSellers = async (req, res) => {
    try {
        const topSellers = await prisma.user.findMany({
            select: {
                id: true,
                firstName: true,
                lastName: true,
                imageUrl: true,
                imagePublicId: true,
                _count: { select: { products: true } }
            },
            orderBy: {
                products: { _count: 'desc' }
            }
        });

        const formatted = topSellers.map(s => ({
            _id: s.id,
            firstName: s.firstName,
            lastName: s.lastName,
            image: { url: s.imageUrl, public_id: s.imagePublicId },
            productCount: s._count.products
        }));

        if (!formatted.length) {
            return res.status(404).json({
                success: false,
                message: "No Top Sellers Yet",
            });
        }

        return res.status(200).json({
            success: true,
            message:"Top Sellers Returned",
            topSellers: formatted,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Internal Server Error",
            error: error.message,
        });
    }
};

// Get Top Buyers
exports.topBuyers = async (req, res) => {
    try {
        const topBuyers = await prisma.user.findMany({
            select: {
                id: true,
                firstName: true,
                lastName: true,
                _count: { select: { winnings: true } }
            },
            orderBy: {
                winnings: { _count: 'desc' }
            }
        });

        const formatted = topBuyers
            .filter(b => b._count.winnings > 0)
            .map(b => ({
                _id: b.id,
                firstName: b.firstName,
                lastName: b.lastName,
                purchaseCount: b._count.winnings
            }));

        if (!formatted.length) {
            return res.status(404).json({
                success: false,
                message: "No Top Buyers Yet",
            });
        }

        return res.status(200).json({
            success: true,
            message:"Top Buyers Returned",
            topBuyers: formatted,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Internal Server Error",
            error: error.message,
        });
    }
};

// Get User Profile Data
exports.getUserProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        
        const user = await prisma.user.findUnique({
            where: { id: userId },
            include: {
                products: {
                    include: { seller: { select: { id: true, firstName: true, lastName: true } } }
                },
                winnings: {
                    include: { seller: { select: { id: true, firstName: true, lastName: true } } }
                },
                bids: true,
                watchlist: {
                    include: {
                        product: {
                            include: { seller: { select: { id: true, firstName: true, lastName: true } } }
                        }
                    }
                }
            }
        });

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found",
            });
        }

        // Get user statistics
        const products = (user.products || []).filter(p => p !== null && p.seller !== null);
        const winnings = (user.winnings || []).filter(w => w !== null && w.seller !== null);
        const bids = (user.bids || []).filter(Boolean);
        const watchlistProducts = (user.watchlist || []).map(w => w.product).filter(p => p !== null && p.seller !== null);

        const totalAuctions = products.length;
        const totalWinnings = winnings.length;
        const totalBids = bids.length;
        const watchListCount = watchlistProducts.length;

        // Get active auctions
        const activeAuctions = products.filter(product => 
            product && product.status === "Live" && new Date(product.auctionEndTime) > new Date()
        );

        // Get completed auctions
        const completedAuctions = products.filter(product => 
            product && (product.status === "Sold" || new Date(product.auctionEndTime) <= new Date())
        );

        // Calculate total value of winnings
        const totalWinningsValue = winnings.reduce((sum, product) => 
            sum + (product ? Number(product.currentBid || product.startingPrice || 0) : 0), 0
        );

        // Get recent activity (last 10 activities)
        const recentBids = await prisma.bid.findMany({
            where: { bidderId: userId },
            include: { product: true },
            orderBy: { createdAt: 'desc' },
            take: 10
        });

        const profileData = {
            user: {
                _id: user.id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                image: { url: user.imageUrl, public_id: user.imagePublicId },
                role: user.role,
                createdAt: user.createdAt
            },
            statistics: {
                totalAuctions,
                activeAuctions: activeAuctions.length,
                completedAuctions: completedAuctions.length,
                totalWinnings,
                totalBids,
                watchListCount,
                totalWinningsValue
            },
            recentActivity: recentBids
        };

        return res.status(200).json({
            success: true,
            message: "User profile data retrieved successfully",
            data: profileData
        });
    } catch (error) {
        console.error("Error in getUserProfile:", error);
        res.status(500).json({
            success: false,
            message: "Internal Server Error",
            error: error.message,
        });
    }
};

// Get User Activity History
exports.getUserHistory = async (req, res) => {
    try {
        const userId = req.user.id;
        const { type = "all", limit = 20 } = req.query;

        let history = [];

        if (type === "all" || type === "created") {
            const createdAuctions = await prisma.product.findMany({
                where: { sellerId: userId },
                orderBy: { createdAt: 'desc' },
                take: parseInt(limit)
            });
            
            history.push(...createdAuctions.map(auction => ({
                id: auction.id,
                type: "created",
                title: auction.title,
                amount: Number(auction.startingPrice),
                date: auction.createdAt,
                status: auction.status,
                image: auction.imageUrl || null
            })));
        }

        if (type === "all" || type === "won") {
            const wonItems = await prisma.product.findMany({
                where: { winnerId: userId }
            });
            
            history.push(...wonItems.map(item => ({
                id: item.id,
                type: "won",
                title: item.title,
                amount: Number(item.currentBid || item.startingPrice),
                date: item.updatedAt,
                status: "completed",
                image: item.imageUrl || null
            })));
        }

        if (type === "all" || type === "bid") {
            const userBids = await prisma.bid.findMany({
                where: { bidderId: userId },
                include: { product: true },
                orderBy: { createdAt: 'desc' },
                take: parseInt(limit)
            });

            const bidHistory = userBids
                .filter(bid => bid.product) // skip bids whose product was deleted
                .map(bid => ({
                    id: bid.id,
                    type: "bid",
                    title: bid.product.title,
                    amount: Number(bid.amount),
                    date: bid.createdAt,
                    status: bid.product.status === "Sold" ? "completed" : "active",
                    image: bid.product.imageUrl || null
                }));
            history.push(...bidHistory);
        }

        // Sort by date (newest first)
        history.sort((a, b) => new Date(b.date) - new Date(a.date));

        return res.status(200).json({
            success: true,
            message: "User history retrieved successfully",
            history: history.slice(0, parseInt(limit))
        });
    } catch (error) {
        console.error("Error in getUserHistory:", error);
        res.status(500).json({
            success: false,
            message: "Internal Server Error",
            error: error.message,
        });
    }
};

// Get User Winnings
exports.getUserWinnings = async (req, res) => {
    try {
        const userId = req.user.id;

        const wonProducts = await prisma.product.findMany({
            where: { winnerId: userId }
        });
        
        if (!wonProducts) {
            return res.status(404).json({
                success: false,
                message: "User not found",
            });
        }

        const winnings = wonProducts.map(item => ({
            id: item.id,
            title: item.title,
            description: item.description,
            finalPrice: Number(item.currentBid || item.startingPrice),
            originalPrice: Number(item.startingPrice),
            buyNowPrice: item.buyNowPrice ? Number(item.buyNowPrice) : null,
            wonDate: item.updatedAt,
            seller: item.sellerId,
            image: item.imageUrl || null,
            category: item.categoryId
        }));

        const totalValue = winnings.reduce((sum, item) => sum + item.finalPrice, 0);
        const totalSavings = winnings.reduce((sum, item) => {
            const savings = item.buyNowPrice ? (item.buyNowPrice - item.finalPrice) : 0;
            return sum + (savings > 0 ? savings : 0);
        }, 0);

        return res.status(200).json({
            success: true,
            message: "User winnings retrieved successfully",
            winnings,
            statistics: {
                totalItems: winnings.length,
                totalValue,
                totalSavings,
                averageSavings: winnings.length > 0 ? Math.round(totalSavings / winnings.length) : 0
            }
        });
    } catch (error) {
        console.error("Error in getUserWinnings:", error);
        res.status(500).json({
            success: false,
            message: "Internal Server Error",
            error: error.message,
        });
    }
};

//delete user account
exports.deleteUserAccount = async (req, res) => {
  try {
    const userId = req.user.id;

    // Delete all bids placed by the user
    await prisma.bid.deleteMany({ where: { bidderId: userId } });

    // Delete all products listed by the user (cascading deletes will handle related bids/watchlist)
    await prisma.product.deleteMany({ where: { sellerId: userId } });

    // Delete watchlist entries
    await prisma.watchlist.deleteMany({ where: { userId } });

    // Delete notifications
    await prisma.notification.deleteMany({ where: { userId } });

    // Delete the user
    await prisma.user.delete({ where: { id: userId } });

    return res.status(200).json({success:true, message: "User account deleted permanently" });
  } catch (error) {
    console.error("Error deleting user account:", error);
    res.status(500).json({ message: "Server error" });
  }
};

exports.toggleWatchlist = async (req, res) => {
  try {
    const userId = req.user.id;
    const { productId } = req.body;

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required"
      });
    }

    const parsedProductId = parseInt(productId);

    // Check if already in watchlist
    const existing = await prisma.watchlist.findUnique({
      where: {
        userId_productId: { userId, productId: parsedProductId }
      }
    });

    let isAdded = false;
    if (!existing) {
      await prisma.watchlist.create({
        data: { userId, productId: parsedProductId }
      });
      isAdded = true;
    } else {
      await prisma.watchlist.delete({
        where: {
          userId_productId: { userId, productId: parsedProductId }
        }
      });
    }

    // Get updated watchlist
    const watchlist = await prisma.watchlist.findMany({
      where: { userId },
      select: { productId: true }
    });

    return res.status(200).json({
      success: true,
      message: isAdded ? "Added to watchlist" : "Removed from watchlist",
      isAdded,
      watchList: watchlist.map(w => w.productId)
    });
  } catch (error) {
    console.error("Error toggling watchlist:", error);
    return res.status(500).json({
      success: false,
      message: "Something went wrong while toggling watchlist",
      error: error.message
    });
  }
};

exports.getWatchlist = async (req, res) => {
  try {
    const userId = req.user.id;
    const watchlistEntries = await prisma.watchlist.findMany({
      where: { userId },
      include: {
        product: {
          include: {
            seller: { select: { id: true, firstName: true, lastName: true } }
          }
        }
      }
    });

    // Filter out deleted products and products whose seller no longer exists (orphan products)
    const validWatchlist = watchlistEntries
      .map(entry => entry.product)
      .filter(item => item !== null && item.seller !== null);

    return res.status(200).json({
      success: true,
      message: "Watchlist retrieved successfully",
      watchlist: validWatchlist
    });
  } catch (error) {
    console.error("Error fetching watchlist:", error);
    return res.status(500).json({
      success: false,
      message: "Something went wrong while fetching watchlist",
      error: error.message
    });
  }
};
