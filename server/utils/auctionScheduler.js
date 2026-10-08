const cron = require('node-cron');
const prisma = require('../config/prismaClient');
const { getIo, getConnectedUsers } = require('../socket/socket');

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
                        bidder: { select: { id: true, firstName: true, lastName: true, email: true } }
                    },
                    orderBy: { amount: 'desc' }
                },
                seller: { select: { id: true, firstName: true, lastName: true, email: true } }
            }
        });

        const io = getIo();
        const connectedUsers = getConnectedUsers();

        for (let auction of expiredAuctions) {
            let highestBid = null;

            if (auction.bids.length > 0) {
                // bids are already sorted desc by amount
                highestBid = auction.bids[0];
            }

            if (highestBid && highestBid.bidder) {
                // An auction with bids is Sold
                await prisma.product.update({
                    where: { id: auction.id },
                    data: {
                        status: "Sold",
                        winnerId: highestBid.bidder.id
                    }
                });

                const winnerName = `${highestBid.bidder.firstName} ${highestBid.bidder.lastName}`;
                const sellerName = auction.seller ? `${auction.seller.firstName} ${auction.seller.lastName}` : "Unknown Seller";

                // Create DB Notification for Winner
                const winnerMessage = `Congratulations! You won the auction for "${auction.title}" with a bid of ₹${highestBid.amount}.`;
                await prisma.notification.create({
                    data: {
                        userId: highestBid.bidder.id,
                        message: winnerMessage
                    }
                });

                // Create DB Notification for Seller
                if (auction.seller) {
                    const sellerMessage = `Your auction for "${auction.title}" has been sold to ${winnerName} for ₹${highestBid.amount}.`;
                    await prisma.notification.create({
                        data: {
                            userId: auction.seller.id,
                            message: sellerMessage
                        }
                    });

                    // Real-time notifications via socket
                    if (io) {
                        const sellerSocketId = connectedUsers[auction.seller.id.toString()];
                        if (sellerSocketId) {
                            io.to(sellerSocketId).emit("bidNotification", {
                                productId: auction.id,
                                message: sellerMessage,
                                timestamp: new Date()
                            });
                        }
                    }
                }

                // Real-time notification for winner
                if (io) {
                    const winnerSocketId = connectedUsers[highestBid.bidder.id.toString()];
                    if (winnerSocketId) {
                        io.to(winnerSocketId).emit("bidNotification", {
                            productId: auction.id,
                            message: winnerMessage,
                            timestamp: new Date()
                        });
                    }
                }
            } else {
                // No bids or bidder deleted - auction is Expired
                await prisma.product.update({
                    where: { id: auction.id },
                    data: { status: "Expired" }
                });

                // Create DB Notification for Seller
                if (auction.seller) {
                    const expiredMessage = `Your auction for "${auction.title}" has expired with no bids.`;
                    await prisma.notification.create({
                        data: {
                            userId: auction.seller.id,
                            message: expiredMessage
                        }
                    });

                    // Real-time socket notification
                    if (io) {
                        const sellerSocketId = connectedUsers[auction.seller.id.toString()];
                        if (sellerSocketId) {
                            io.to(sellerSocketId).emit("bidNotification", {
                                productId: auction.id,
                                message: expiredMessage,
                                timestamp: new Date()
                            });
                        }
                    }
                }
            }

            // Broadcast general auction status update
            if (io) {
                io.emit("auctionEnded", {
                    productId: auction.id,
                    status: highestBid ? "Sold" : "Expired",
                    winner: highestBid ? highestBid.bidder.id : null,
                    finalPrice: highestBid ? Number(highestBid.amount) : Number(auction.startingPrice)
                });
            }
        }
    } catch (error) {
        console.error("Error updating expired auctions scheduler:", error);
    }
});