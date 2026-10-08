const prisma = require('../config/prismaClient');
const { uploadToCloudinary, deleteFromCloudinary } = require('../utils/cloudinaryUpload');

exports.createAuction = async (req, res) => {
    try{
        const { title, description, category, tag, startingPrice, auctionDate } = req.body;
        
        const sellerId = req.user.id;

        if(!title || !description || !category || !startingPrice || !auctionDate){
            return res.status(400).json({
                success:false,
                message:"All fields are required"
            })
        }

        const endTime = new Date(auctionDate);

        if (isNaN(endTime.getTime())) {
            return res.status(400).json({
                success: false,
                message: "Invalid auction end time format"
            });
        }

        if (endTime <= new Date()) {
            return res.status(400).json({
                success: false,
                message: "Auction end time must be in the future"
            });
        }

        // Check if the category is valid
        const categoryDetails = await prisma.category.findUnique({ where: { id: parseInt(category) } });
        if (!categoryDetails) {
            return res.status(404).json({
                success: false,
                message: "Category details not found",
            });
        }

        // Handle image upload to Cloudinary
        let imageUrl = null;
        let imagePublicId = null;
        if(req.file){
            try {
                const imageData = await uploadToCloudinary(req.file);
                imageUrl = imageData.url;
                imagePublicId = imageData.public_id;
            } catch (error) {
                return res.status(500).json({
                    success: false,
                    message: "Failed to upload image to Cloudinary"
                });
            }
        }

        const newProduct = await prisma.product.create({
            data: {
                title,
                description,
                categoryId: parseInt(category),
                tag: tag ? tag.split(",") : [],
                imageUrl,
                imagePublicId,
                sellerId,
                startingPrice: parseFloat(startingPrice),
                auctionEndTime: endTime
            }
        });

        return res.status(200).json({
            success:true,
            message:"Product Auctioned Successfully and is Live",
            product: newProduct
        });
    }
    catch(error){
        console.log(error);
        return res.status(500).json({
            success:false,
            message:"Something went wrong while creating an auction"
        })
    }
}

//fetch all user auctions
exports.fetchAllUserAuctions = async (req, res) => {
    try{    
        const userId = req.user.id;
        
        const auctions = await prisma.product.findMany({
            where: { sellerId: userId },
            select: {
                id: true,
                title: true,
                description: true,
                imageUrl: true,
                imagePublicId: true,
                startingPrice: true,
                currentBid: true,
                auctionEndTime: true,
                status: true,
                createdAt: true,
                category: { select: { name: true } }
            },
            orderBy: { createdAt: 'desc' }
        });

        return res.status(200).json({
            success:true,
            message:"All auctions fetched",
            auctions
        });
    }
    catch(error){
        console.log(error);
        return res.status(500).json({
            success:false,
            message:"Something went wrong while fetching auctions"
        })
    }
}

exports.deleteAuction = async (req, res) => {
    try{
        const { auctionId } = req.params;
        const userId = req.user.id;

        const auction = await prisma.product.findUnique({
            where: { id: parseInt(auctionId) },
            include: { bids: true }
        });

        if(!auction){
            return res.status(404).json({
                success:false,
                message:"Auction not found"
            })
        }

        if (auction.bids && auction.bids.length > 0) {
            return res.status(400).json({
                success: false,
                message: "Cannot delete auction after bidding has started"
            });
        }

        if(auction.sellerId !== userId){
            return res.status(403).json({
                success:false,
                message:"Not Authenticated to delete auction"
            });
        }

        // Delete image from Cloudinary if it exists
        if (auction.imagePublicId) {
            try {
                await deleteFromCloudinary(auction.imagePublicId);
            } catch (err) {
                console.error("Error deleting image from Cloudinary:", err);
            }
        }

        // Prisma cascades will handle related watchlist entries
        await prisma.product.delete({ where: { id: parseInt(auctionId) } });

        return res.status(200).json({
            success: true,
            message: "Auction deleted successfully",
        });
    }
    catch(error){
        console.error("Error deleting auction:", error);
        return res.status(500).json({
            success: false,
            message: "Something went wrong while deleting the auction",
        });
    }
}

// Edit auction controller
exports.editAuction = async (req, res) => {
    try {
        const { auctionId } = req.params;
        const userId = req.user.id;
        const { title, description, category, tag, startingPrice, auctionEndTime } = req.body;

        // Find auction
        const auction = await prisma.product.findUnique({
            where: { id: parseInt(auctionId) },
            include: { bids: true }
        });

        if (!auction) {
            return res.status(404).json({
                success: false,
                message: "Auction not found"
            });
        }
        if (auction.sellerId !== userId) {
            return res.status(403).json({
                success: false,
                message: "Not authorized to edit this auction"
            });
        }

        if (auction.bids && auction.bids.length > 0) {
            return res.status(400).json({
                success: false,
                message: "Cannot edit auction after bidding has started"
            });
        }

        // Build update data
        const updateData = {};
        if (title !== undefined) updateData.title = title;
        if (description !== undefined) updateData.description = description;
        if (category !== undefined) updateData.categoryId = parseInt(category);
        if (tag !== undefined) updateData.tag = typeof tag === 'string' ? tag.split(',') : tag;
        if (startingPrice !== undefined) updateData.startingPrice = parseFloat(startingPrice);
        if (auctionEndTime !== undefined) updateData.auctionEndTime = new Date(auctionEndTime);

        // Handle image update if provided
        if (req.file) {
            if (auction.imagePublicId) {
                try {
                    await deleteFromCloudinary(auction.imagePublicId);
                } catch (err) {
                    console.error("Error deleting old image from Cloudinary:", err);
                }
            }
            // Upload new image
            try {
                const imageData = await uploadToCloudinary(req.file);
                updateData.imageUrl = imageData.url;
                updateData.imagePublicId = imageData.public_id;
            } catch (err) {
                return res.status(500).json({
                    success: false,
                    message: "Failed to upload new image to Cloudinary"
                });
            }
        }

        // Update auction
        const updatedAuction = await prisma.product.update({
            where: { id: parseInt(auctionId) },
            data: updateData
        });

        return res.status(200).json({
            success: true,
            message: "Auction updated successfully",
            auction: updatedAuction
        });
    } catch (error) {
        console.error("Error editing auction:", error);
        return res.status(500).json({
            success: false,
            message: "Something went wrong while editing the auction"
        });
    }
};

// Fetch all live auctions to display
exports.fetchAuctions = async (req, res) => {
    try {
        const auctions = await prisma.product.findMany({
            where: { status: "Live" },
            include: {
                category: { select: { id: true, name: true } },
                seller: { select: { id: true, firstName: true, lastName: true } }
            }
        });

        // Filter out orphan auctions where the seller no longer exists
        const validAuctions = auctions.filter(auction => auction.seller !== null);

        if (!validAuctions || validAuctions.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No Live Auctions Found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "Live auctions returned successfully",
            auctions: validAuctions
        });
    } catch (error) {
        console.error("Error fetching auctions:", error);
        return res.status(500).json({
            success: false,
            message: "Something went wrong while fetching the auctions",
        });
    }
};

// Fetch top 3 newest auctions for featured section
exports.fetchFeaturedAuctions = async (req, res) => {
    try {
        const featured = await prisma.product.findMany({
            where: { status: "Live" },
            orderBy: { createdAt: 'desc' },
            include: {
                category: { select: { id: true, name: true } },
                seller: { select: { id: true, firstName: true, lastName: true, imageUrl: true, imagePublicId: true } }
            }
        });

        // Filter out orphan auctions where the seller no longer exists
        const validFeatured = featured.filter(auction => auction.seller !== null).slice(0, 3);

        return res.status(200).json({
            success: true,
            message: "Featured auctions fetched successfully",
            featured: validFeatured
        });
    } catch (error) {
        console.error("Error fetching featured auctions:", error);
        return res.status(500).json({
            success: false,
            message: "Something went wrong while fetching featured auctions",
        });
    }
};

//fetch specific auction
exports.fetchSpecificAuction = async (req, res) => {
    try{
        const {auctionId} = req.query;

        if(!auctionId){
            return res.status(404).json({
                success:false,
                message:"No Auction Id"
            })
        }

        const auctionDetails = await prisma.product.findUnique({
            where: { id: parseInt(auctionId) },
            include: {
                seller: { select: { id: true, firstName: true, lastName: true, imageUrl: true, imagePublicId: true } },
                category: { select: { id: true, name: true, description: true } },
                bids: {
                    include: {
                        bidder: { select: { id: true, firstName: true, lastName: true, imageUrl: true, imagePublicId: true } }
                    },
                    orderBy: { amount: 'desc' }
                }
            }
        });
        
        if(!auctionDetails || auctionDetails.seller === null){
            return res.status(400).json({
                success:false,
                message:"Could not find the Auction Details or the seller no longer exists"
            })
        }

        return res.status(200).json({
            success:true,
            message:"Auction Details fetched successfully",
            auctionDetails,
        })
    }
    catch(error){
        console.error("Error fetching auction Details:", error);
        return res.status(500).json({
            success: false,
            message: "Something went wrong while fetching the auction Details",
        });
    }
}
