const prisma = require("../config/prismaClient");
const { getIo, getConnectedUsers } = require("../socket/socket.js");

exports.placeBid = async (req, res) => {
  try {
    const { productId, bidAmount } = req.body;
    const bidderId = req.user.id;

    if (!productId || !bidAmount) {
      return res.status(400).json({ success: false, message: "Product ID and amount are required" });
    }

    const product = await prisma.product.findUnique({ where: { id: parseInt(productId) } });
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    // Check if the auction has already ended
    if (new Date(product.auctionEndTime) <= new Date() || product.status !== "Live") {
      return res.status(400).json({ success: false, message: "This auction has ended" });
    }

    // Check if the bidder is the seller
    if (product.sellerId === bidderId) {
      return res.status(400).json({ success: false, message: "You cannot bid on your own product" });
    }

    const highestBid = await prisma.bid.findFirst({
      where: { productId: parseInt(productId) },
      orderBy: { amount: 'desc' }
    });

    // Validate that bid is higher than current highest bid AND >= starting price
    const minPrice = highestBid ? Number(highestBid.amount) : Number(product.startingPrice);
    if (bidAmount <= minPrice) {
      return res.status(400).json({
        success: false,
        message: highestBid
          ? `Your bid must be higher than the current highest bid of ₹${highestBid.amount}`
          : `Your bid must be at least the starting price of ₹${product.startingPrice}`
      });
    }

    // Fetch user details for notification
    const bidder = await prisma.user.findUnique({ where: { id: bidderId } });
    const bidderName = `${bidder.firstName} ${bidder.lastName}`;

    // Create new bid and update product's currentBid in a transaction
    const [newBid] = await prisma.$transaction([
      prisma.bid.create({
        data: {
          productId: parseInt(productId),
          bidderId,
          amount: parseFloat(bidAmount)
        }
      }),
      prisma.product.update({
        where: { id: parseInt(productId) },
        data: { currentBid: parseFloat(bidAmount) }
      })
    ]);

    const io = getIo();
    const connectedUsers = getConnectedUsers();

    // Get total bids count
    const totalBids = await prisma.bid.count({ where: { productId: parseInt(productId) } });

    // Notify seller
    const sellerMessage = `New bid of ₹${bidAmount} placed on your product "${product.title}" by ${bidderName}`;
    await prisma.notification.create({
      data: {
        userId: product.sellerId,
        message: sellerMessage
      }
    });

    if (io) {
      const sellerSocketId = connectedUsers[product.sellerId.toString()];
      if (sellerSocketId) {
        io.to(sellerSocketId).emit("bidNotification", {
          productId,
          bidAmount,
          bidderEmail: bidder.email,
          message: sellerMessage,
          timestamp: new Date()
        });
      }
    }

    // Notify previous highest bidder if they exist and are not the current bidder
    if (highestBid && highestBid.bidderId !== bidderId) {
      const outbidMessage = `You have been outbid on "${product.title}". The new highest bid is ₹${bidAmount}.`;
      await prisma.notification.create({
        data: {
          userId: highestBid.bidderId,
          message: outbidMessage
        }
      });

      if (io) {
        const outbidSocketId = connectedUsers[highestBid.bidderId.toString()];
        if (outbidSocketId) {
          io.to(outbidSocketId).emit("bidNotification", {
            productId,
            bidAmount,
            message: outbidMessage,
            timestamp: new Date()
          });
        }
      }
    }

    // Emit live update to all users watching or viewing this product
    if (io) {
      io.emit("productUpdate", {
        productId,
        currentBid: bidAmount,
        totalBids
      });
    }

    return res.status(201).json({ success: true, message: "Bid placed successfully", bid: newBid });
  } catch (error) {
    console.error("Error placing bid:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.editBid = async (req, res) => {
  try {
    const { bidId } = req.params;
    const { bidAmount } = req.body;

    if (!bidAmount) {
      return res.status(400).json({ success: false, message: "Bid amount is required" });
    }

    const bid = await prisma.bid.findUnique({ where: { id: parseInt(bidId) } });
    if (!bid) {
      return res.status(404).json({ success: false, message: "Bid not found" });
    }

    // Ensure only the bidder can edit their bid
    if (bid.bidderId !== req.user.id) {
      return res.status(403).json({ success: false, message: "You can only edit your own bids" });
    }

    const product = await prisma.product.findUnique({ where: { id: bid.productId } });
    if (!product || new Date(product.auctionEndTime) <= new Date() || product.status !== "Live") {
      return res.status(400).json({ success: false, message: "Cannot edit bid on an ended/inactive auction" });
    }

    // Check if new amount is higher than current highest bid
    const highestBid = await prisma.bid.findFirst({
      where: { productId: bid.productId },
      orderBy: { amount: 'desc' }
    });
    if (highestBid && bidAmount <= Number(highestBid.amount) && highestBid.id !== parseInt(bidId)) {
      return res.status(400).json({ success: false, message: `Your new bid must be higher than the highest bid of ₹${highestBid.amount}` });
    }

    if (bidAmount < Number(product.startingPrice)) {
      return res.status(400).json({ success: false, message: `Your bid must be at least the starting price of ₹${product.startingPrice}` });
    }

    // Update bid amount
    const updatedBid = await prisma.bid.update({
      where: { id: parseInt(bidId) },
      data: { amount: parseFloat(bidAmount) }
    });

    // Update product's currentBid - find new highest bid
    const newHighestBid = await prisma.bid.findFirst({
      where: { productId: bid.productId },
      orderBy: { amount: 'desc' }
    });

    await prisma.product.update({
      where: { id: bid.productId },
      data: { currentBid: newHighestBid ? newHighestBid.amount : 0 }
    });

    const totalBids = await prisma.bid.count({ where: { productId: bid.productId } });

    const io = getIo();
    if (io) {
      io.emit("productUpdate", {
        productId: product.id,
        currentBid: newHighestBid ? Number(newHighestBid.amount) : 0,
        totalBids
      });
    }

    return res.status(200).json({ success: true, message: "Bid updated successfully", bid: updatedBid });
  } catch (error) {
    console.error("Error editing bid:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.deleteBid = async (req, res) => {
  try {
    const { bidId } = req.params;

    const bid = await prisma.bid.findUnique({ where: { id: parseInt(bidId) } });
    if (!bid) {
      return res.status(404).json({ success: false, message: "Bid not found" });
    }

    // Ensure only the bidder can delete their bid
    if (bid.bidderId !== req.user.id) {
      return res.status(403).json({ success: false, message: "You can only delete your own bids" });
    }

    const product = await prisma.product.findUnique({ where: { id: bid.productId } });
    if (!product || new Date(product.auctionEndTime) <= new Date() || product.status !== "Live") {
      return res.status(400).json({ success: false, message: "Cannot delete bid on an ended/inactive auction" });
    }

    // Delete the bid
    await prisma.bid.delete({ where: { id: parseInt(bidId) } });

    // Update product's currentBid after deletion
    const highestBid = await prisma.bid.findFirst({
      where: { productId: bid.productId },
      orderBy: { amount: 'desc' }
    });

    await prisma.product.update({
      where: { id: bid.productId },
      data: { currentBid: highestBid ? highestBid.amount : 0 }
    });

    const totalBids = await prisma.bid.count({ where: { productId: bid.productId } });

    const io = getIo();
    if (io) {
      io.emit("productUpdate", {
        productId: product.id,
        currentBid: highestBid ? Number(highestBid.amount) : 0,
        totalBids
      });
    }

    return res.status(200).json({ success: true, message: "Bid deleted successfully" });
  } catch (error) {
    console.error("Error deleting bid:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
