const cron = require('node-cron');
const prisma = require('../config/prismaClient');
const { getIo, emitToUser } = require('../socket/socket');

const notify = async (userId, productId, message) => {
    await prisma.notification.create({ data: { userId, message } });
    emitToUser(userId, "bidNotification", { productId, message, timestamp: new Date() });
};

const closeAuction = async (auction) => {
    // bids are sorted desc by amount, so the first one is the winner
    const highestBid = auction.bids[0] || null;
    const sold = Boolean(highestBid && highestBid.bidder);

    // Claim the auction atomically: only flip it if it is STILL Live.
    // If two server instances run this job at the same moment, only one
    // UPDATE matches; the other gets count 0 and skips, so nobody gets
    // duplicate "you won" notifications.
    const { count } = await prisma.product.updateMany({
        where: { id: auction.id, status: "Live" },
        data: sold
            ? { status: "Sold", winnerId: highestBid.bidder.id }
            : { status: "Expired" }
    });
    if (count === 0) return;

    if (sold) {
        const winnerName = `${highestBid.bidder.firstName} ${highestBid.bidder.lastName}`;
        await notify(
            highestBid.bidder.id,
            auction.id,
            `Congratulations! You won the auction for "${auction.title}" with a bid of ₹${highestBid.amount}.`
        );
        if (auction.seller) {
            await notify(
                auction.seller.id,
                auction.id,
                `Your auction for "${auction.title}" has been sold to ${winnerName} for ₹${highestBid.amount}.`
            );
        }
    } else if (auction.seller) {
        await notify(
            auction.seller.id,
            auction.id,
            `Your auction for "${auction.title}" has expired with no bids.`
        );
    }

    const io = getIo();
    if (io) {
        io.emit("auctionEnded", {
            productId: auction.id,
            status: sold ? "Sold" : "Expired",
            winner: sold ? highestBid.bidder.id : null,
            finalPrice: sold ? Number(highestBid.amount) : Number(auction.startingPrice)
        });
    }
};

// cron scheduler running every minute
cron.schedule("* * * * *", async () => {
    try {
        const expiredAuctions = await prisma.product.findMany({
            where: {
                status: "Live",
                auctionEndTime: { lte: new Date() }
            },
            include: {
                bids: {
                    include: {
                        bidder: { select: { id: true, firstName: true, lastName: true } }
                    },
                    orderBy: [{ amount: 'desc' }, { id: 'asc' }],
                    take: 1
                },
                seller: { select: { id: true, firstName: true, lastName: true } }
            }
        });

        for (const auction of expiredAuctions) {
            // One failing auction should not stop the others from closing.
            try {
                await closeAuction(auction);
            } catch (error) {
                console.error(`Error closing auction ${auction.id}:`, error);
            }
        }
    } catch (error) {
        console.error("Error updating expired auctions scheduler:", error);
    }
});
