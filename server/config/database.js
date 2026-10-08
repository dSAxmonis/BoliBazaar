const prisma = require('./prismaClient');

const connectDB = async () => {
    try {
        // Prisma connects lazily on first query, but we can force-check the connection:
        await prisma.$connect();
        console.log("MySQL Connected (Prisma)");

        // Seed default categories if empty
        const count = await prisma.category.count();
        if (count === 0) {
            const defaultCategories = [
                { name: "Art & Collectibles", description: "Paintings, sculptures, rare collectibles" },
                { name: "Jewelry & Watches", description: "Fine jewelry, luxury watches" },
                { name: "Vehicles", description: "Cars, bikes, and other vehicles" },
                { name: "Real Estate", description: "Properties and land" },
                { name: "Fashion", description: "Clothing, bags, accessories" },
                { name: "Electronics", description: "Gadgets, computers, and devices" },
                { name: "Gaming", description: "Gaming gear, consoles, accounts" },
                { name: "Antiques", description: "Vintage and retro items" }
            ];
            await prisma.category.createMany({ data: defaultCategories });
            console.log("Database seed ed with default categories.");
        }
    }
    catch(error){
        console.log("ERROR IN MYSQL CONNECTION: ", error);
    }
}

module.exports = connectDB;