const prisma = require("../config/prismaClient");
const { getIo, emitToUser } = require("../socket/socket.js");

// Thrown inside a transaction when the conditional update matched no row,
// i.e. another bid got there first or the auction closed meanwhile.
class BidConflictError extends Error {}

// Parse a bid amount from the request body. Money is stored as
// Decimal(12,2), so reject anything with more than two decimals.
const parseAmount = (value) => {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (Math.round(amount * 100) !== amount * 100) return null;
  return amount;
};

// Atomically raise a product's currentBid to `amount`.
//
// The "is this bid high enough / is the auction still live" check is part of
// the UPDATE's WHERE clause, so the database evaluates it and writes in one
// step. MySQL locks the product row while updating; a concurrent bid waits
// for the lock and then re-checks the WHERE clause against the new value.
// So two bids can never both pass against the same old price.
const raiseCurrentBid = async (tx, productId, amount) => {
  const { count } = await tx.product.updateMany({
    where: {
      id: productId,
      status: "Live",
      auctionEndTime: { gt: new Date() },
      currentBid: { lt: amount },
      startingPrice: { lte: amount }
    },
    data: { currentBid: amount }
  });
  if (count === 0) throw new BidConflictError();
};

// Tell everyone viewing the auction that the price changed.
const broadcastProductUpdate = async (productId) => {
  const io = getIo();
  if (!io) return;
  const [product, totalBids] = await Promise.all([
    prisma.product.findUnique({ where: { id: productId }, select: { currentBid: true } }),
    prisma.bid.count({ where: { productId } })
  ]);
  io.emit("productUpdate", {
    productId,
    currentBid: product ? Number(product.currentBid) : 0,
    totalBids
  });
};

const notify = async (userId, message, extra = {}) => {
  await prisma.notification.create({ data: { userId, message } });
  emitToUser(userId, "bidNotification", { ...extra, message, timestamp: new Date() });
};

// Explain why a conflicting bid was rejected, using the latest state.
const conflictResponse = async (res, productId) => {
  const latest = await prisma.product.findUnique({ where: { id: productId } });
  if (!latest || latest.status !== "Live" || new Date(latest.auctionEndTime) <= new Date()) {
    return res.status(400).json({ success: false, message: "This auction has ended" });
  }
  const hasBids = Number(latest.currentBid) > 0;
  return res.status(409).json({
    success: false,
    message: hasBids
      ? `Your bid must be higher than the current highest bid of ₹${latest.currentBid}`
      : `Your bid must be at least the starting price of ₹${latest.startingPrice}`,
    currentBid: Number(latest.currentBid)
  });
};

exports.placeBid = async (req, res) => {
  try {
    const productId = parseInt(req.body.productId);
    const amount = parseAmount(req.body.bidAmount);
    const bidderId = req.user.id;

    if (!productId || amount === null) {
      return res.status(400).json({ success: false, message: "A valid product ID and amount are required" });
    }

    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }
    if (product.sellerId === bidderId) {
      return res.status(400).json({ success: false, message: "You cannot bid on your own product" });
    }

    let newBid;
    let previousHighest;
    try {
      ({ newBid, previousHighest } = await prisma.$transaction(async (tx) => {
        // 1. Check-and-write in one statement (takes the row lock).
        await raiseCurrentBid(tx, productId, amount);

        // 2. Now that we hold the lock, read who was leading before us.
        const prev = await tx.bid.findFirst({
          where: { productId },
          orderBy: [{ amount: "desc" }, { id: "desc" }]
        });

        // 3. Record the bid. Commits together with the price update.
        const created = await tx.bid.create({
          data: { productId, bidderId, amount }
        });

        return { newBid: created, previousHighest: prev };
      }));
    } catch (err) {
      if (err instanceof BidConflictError) return conflictResponse(res, productId);
      throw err;
    }

    // Notifications run after the commit, so a slow socket/DB write here can
    // never undo or block the bid itself.
    const bidder = await prisma.user.findUnique({
      where: { id: bidderId },
      select: { firstName: true, lastName: true, email: true }
    });
    const bidderName = bidder ? `${bidder.firstName} ${bidder.lastName}` : "a bidder";

    if (product.sellerId) {
      await notify(
        product.sellerId,
        `New bid of ₹${amount} placed on your product "${product.title}" by ${bidderName}`,
        { productId, bidAmount: amount }
      );
    }

    if (previousHighest && previousHighest.bidderId !== bidderId) {
      await notify(
        previousHighest.bidderId,
        `You have been outbid on "${product.title}". The new highest bid is ₹${amount}.`,
        { productId, bidAmount: amount }
      );
    }

    await broadcastProductUpdate(productId);

    return res.status(201).json({ success: true, message: "Bid placed successfully", bid: newBid });
  } catch (error) {
    console.error("Error placing bid:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// Editing a bid may only RAISE it above the current highest bid. Lowering a
// bid would let a bidder push the price up and then drop it ("bid shielding").
exports.editBid = async (req, res) => {
  try {
    const bidId = parseInt(req.params.bidId);
    const amount = parseAmount(req.body.bidAmount);

    if (!bidId || amount === null) {
      return res.status(400).json({ success: false, message: "A valid bid amount is required" });
    }

    const bid = await prisma.bid.findUnique({ where: { id: bidId } });
    if (!bid) {
      return res.status(404).json({ success: false, message: "Bid not found" });
    }
    if (bid.bidderId !== req.user.id) {
      return res.status(403).json({ success: false, message: "You can only edit your own bids" });
    }
    if (amount <= Number(bid.amount)) {
      return res.status(400).json({ success: false, message: "You can only increase your bid" });
    }

    let updatedBid;
    let previousHighest;
    try {
      ({ updatedBid, previousHighest } = await prisma.$transaction(async (tx) => {
        await raiseCurrentBid(tx, bid.productId, amount);
        const prev = await tx.bid.findFirst({
          where: { productId: bid.productId },
          orderBy: [{ amount: "desc" }, { id: "desc" }]
        });
        const updated = await tx.bid.update({ where: { id: bidId }, data: { amount } });
        return { updatedBid: updated, previousHighest: prev };
      }));
    } catch (err) {
      if (err instanceof BidConflictError) return conflictResponse(res, bid.productId);
      throw err;
    }

    if (previousHighest && previousHighest.bidderId !== req.user.id) {
      const product = await prisma.product.findUnique({
        where: { id: bid.productId },
        select: { title: true }
      });
      await notify(
        previousHighest.bidderId,
        `You have been outbid on "${product?.title}". The new highest bid is ₹${amount}.`,
        { productId: bid.productId, bidAmount: amount }
      );
    }

    await broadcastProductUpdate(bid.productId);

    return res.status(200).json({ success: true, message: "Bid updated successfully", bid: updatedBid });
  } catch (error) {
    console.error("Error editing bid:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// A bid can be withdrawn only while it is NOT the leading bid, so the
// current price never drops.
exports.deleteBid = async (req, res) => {
  try {
    const bidId = parseInt(req.params.bidId);

    const bid = await prisma.bid.findUnique({ where: { id: bidId } });
    if (!bid) {
      return res.status(404).json({ success: false, message: "Bid not found" });
    }
    if (bid.bidderId !== req.user.id) {
      return res.status(403).json({ success: false, message: "You can only delete your own bids" });
    }

    const product = await prisma.product.findUnique({ where: { id: bid.productId } });
    if (!product || new Date(product.auctionEndTime) <= new Date() || product.status !== "Live") {
      return res.status(400).json({ success: false, message: "Cannot delete bid on an ended/inactive auction" });
    }
    if (Number(bid.amount) >= Number(product.currentBid)) {
      return res.status(400).json({ success: false, message: "The leading bid cannot be withdrawn" });
    }

    await prisma.bid.delete({ where: { id: bidId } });
    await broadcastProductUpdate(bid.productId);

    return res.status(200).json({ success: true, message: "Bid deleted successfully" });
  } catch (error) {
    console.error("Error deleting bid:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
