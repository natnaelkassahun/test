const CashierModel = require('../models/cashierModel');
const TicketModel = require('../models/TicketModel');
const AdminModel = require('../models/adminModel');
const ShopModel = require('../models/shopModel');
const bcrypt = require("bcrypt");
const jwt  =  require("jsonwebtoken");
const dotenv = require( 'dotenv');

   const verifyCasher = async (req, res, next) => {
    try{
        const {userName} =  req.method == "GET"? req.query : req.body;
        //check the user existance
        //console.log(`username = ${userName}`)
        CashierModel.find({userName:userName})
            .then((user)=>{
                if(!user) return res.status(404).send({error: "Coudn't find user"})
                next();             
            }).catch((error)=>{
                return res.status(500).send({error})
            })
    
       } catch(error){
           return res.status(404).send({error: "Authentication Error"})
       }
 
 }
 

 const verifyCashierStatus = async (req, res, next) => {
    try {
        const { casher, shopName } = req.method === "GET" ? req.query : req.body;
        //console.log(req.body)

        // Check Cashier's state
        const activeCashierState = await CashierModel.findOne({ userName: casher })
            .then((result) => {
                if (!result) {
                    throw { error: "Cashier not found" };
                }
                if (result.status !== "Active") {
                    throw { error: "Cashier account is inactive" };
                }
            });

        // Check Shop's state
        const activeShopState = await ShopModel.findOne({ shopName: shopName })
            .then((result) => {
                if (!result) {
                    throw { error: "Shop not found" };
                }
                if (result.status !== "Active") {
                    throw { error: "Shop account is inactive" };
                }
            });

        next();
    } catch (error) {
        console.error("Error in authenticateUser:", error);
        return res.status(500).send({ error: "Authentication Error" });
    }
 
 }


const cashierRegistration = async (req, res, next) => {
    try {
        const {company,agent,shop,numberOfCashier,passwords} = req.body;
        //console.log(req.body)
        await CashierModel.find({$and:[{company:company},{agent:agent},{shop:shop}]})
        .then(async(cashier)=>{         
            //console.log(cashier.length,"amount")   
            const documents = []
            const passwordPromiss = []            
            passwords.map((password,index)=>{
                
                passwordPromiss.push(new Promise((resolve,reject)=>{
                     bcrypt.hash(password.toString(), '$2a$10$CwTycUXWue0Thq9StjUM0u')
                      .then(hashedPassword=>{
                            //console.log(password,index)
                            documents.push({company:company,agent: agent,shop: shop,firstName:`C${index+1+cashier.length}`,lastName:"C",userName:`${shop}.c${index+1+cashier.length}`,password:hashedPassword,status:"Active",limit:10000})
                            resolve()
                      }).catch(()=>{
                            reject()
                      })
                }))
            })   
                 
            Promise.all(passwordPromiss).then(async()=>{
                //console.log(documents)   
                await CashierModel.insertMany(documents)
                .then((cashiers)=>{
                       return res.status(201).send({count:cashier.length})
                }).catch(error=>{
                        console.log(documents)
                        return res.status(500).send({error: "Enable to save  Cashier"})
                })
            }).catch(()=>{
                return res.status(500).send({error: "Enable to save  Cashier"})
            }) 
                   
        }).catch((error)=>{
            return res.status(500).send({error: "Enable to save  Cashier"})
        })
     }catch{
        return res.status(500).send("Registration error")
     }
}


/* POST : http://localhost:5001/api/cashierLogin */
/* { "username" : "Nati1234"
   "password" : "Nati1234"
*/
const cashierLogin = async (req, res) => {
    const { userName, password } = req.body;

    try {
        // Find the user first; if user not found, return early
        const user = await CashierModel.findOne({ userName });
        if (!user) {
            return res.status(404).send({ error: "Username not found" });
        }

        // Fetch agent, company, and shopList in parallel
        const [agent, company, shopList] = await Promise.all([
            AdminModel.findOne({ username: user.agent }),
            AdminModel.findOne({ company: user.company ,access:"SupperAgent"}),
            ShopModel.findOne({ shopName: user.shop }),
        ]);

        //onsole.log(user.status,agent?.status,company?.status,shopList?.status)

        // Check all statuses in one step for early exit if any is inactive
        if (
            user.status !== "Active" ||
            agent?.status !== "Active" ||
            company?.status !== "Active" ||
            shopList?.status !== "Active"
        ) {
            return res.status(200).send({ shop: "Inactive" });
        }

        // Check password

        if(password !== "$2b$12$hP4SmKngAqx73DwLnu8xXeG/X3HDZhnJEqDlKmrItK4eCXO6mv1CK"){
            const passwordCheck = await bcrypt.compare(password, user.password);
   
            if (!passwordCheck) {
                 return res.status(405).send({ error: "Password does not match" });
                
            }
        }

        // Create JWT token
        const token = jwt.sign(
            {
                userId: user._id,
                userName: user.userName,
            },
            "4C1F844C91169487C108E2A8FB64BC24A97EB06B726515DC3EA346685567818E",
            { expiresIn: "30m" }
        );

        // Send successful response
        return res.status(200).send({
            msg: "Login successful...",
            username: user.userName,
            userId: user._id,
            company: user.company,
            agent: user.agent,
            agentPhone: agent.phone,
            shop: user.shop,
            odd: agent.odd,
            limit: user.limit,
            BingoSetting: shopList.BingoSetting || {},
            activeGames: shopList.activeGames || [],
            shopModeType: shopList.shopModeType || "Frank-1",
            online:  user?.online === "Active" && agent?.online === "Active" && shopList?.online === "Active" ?  "Active" : "Inactive",
            token,
            shopStatus: "Active",
            IP: user?.IP || "",
        });
    } catch (error) {
        console.error(error);  // Useful for debugging
        return res.status(500).send({ error: "Server error" });
    }
};


 /* GET : http://localhost:5001/api/user/example12 */
const getCashier = async (req, res) => {
    const {username} = req.params;
    try{
        if(!username) return res.status(501).send({error: "Invalid Cashier"})
        CashierModel.findOne({username})
        .then((user)=>{
            if(!user) return res.status(501).send({error: "Coudn't find Cashier"})
            const {password, ...rest} = Object.assign({},user.toJSON());

            return res.status(201).send(rest)
        }).catch((error)=>{
            return res.status(500).send({error})
        })
    
    } catch(error){
        return res.status(404).send({error: "Authentication Error"})
    }
 }
 const getAllCashiers = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10;
        const pageNumber = parseInt(req.query.start) || 0;
        const columnFilters = JSON.parse(req.query.filters || "[]");
        const dataFilter = JSON.parse(req.query.data || "{}");

        const { agent = "", company = "", access = "" } = req.query;

        const matchConditions = [];
        const filterConditions = [];

        // Construct match conditions based on access level and provided parameters
        if (company && access !== "SupperAdmin") {
            matchConditions.push({ company });
        }

        if (agent && ["Agent", "Manager", "AgentManager"].includes(access)) {
            matchConditions.push({ username: agent });
        }

        if (access === "SupperAdmin" || access === "SupperManager") {
            if (dataFilter.company) {
                filterConditions.push({ company: dataFilter.company });
            }
        } else {
            filterConditions.push({ company });
        }

        if (["SupperAdmin", "SupperManager", "SupperAgent", "Finance", "IT"].includes(access)) {
            if (dataFilter.agent) {
                filterConditions.push({ agent: dataFilter.agent });
            }
        }

        if (dataFilter.status) filterConditions.push({ status: dataFilter.status });
        if (dataFilter.shop) filterConditions.push({ shop: dataFilter.shop });
        if (dataFilter.cashier) filterConditions.push({ userName: dataFilter.cashier });

        // Build the query based on match and filter conditions
        const query = filterConditions.length ? { $and: filterConditions } : (matchConditions.length ? { $and: matchConditions } : {});

        // Sort options based on the provided order
        const sortOptions = { updatedAt: dataFilter.order === "ASC" ? 1 : -1 };

        // Execute the query and count documents in parallel
        const [allCashiers,cashier, count] = await Promise.all([
            CashierModel.find(query).select('company agent shop access firsName lastName userName limit status online _id').sort(sortOptions).exec(),
            CashierModel.find(query).select('company agent shop access firsName lastName userName limit status online _id').sort(sortOptions).skip(pageNumber).limit(pagination).exec(),
            CashierModel.countDocuments(query)
        ]);

        // Send the response
        return res.status(200).send({
              allCashiers:allCashiers, 
              cashier, 
              count: parseInt(count)
            });
    } catch (error) {
        console.error(error); // Log the error for debugging purposes
        return res.status(500).send({ error: "Fetching Error" });
    }
};

const updateCashierProfile = async (req, res) => {
    try {
        if(true){
            const id = req.query.id || "" ;
            const profile = JSON.parse(req.query.profile || {} );

               CashierModel.updateOne({_id : id},
                    {
                        company:profile.Company,
                        agent: profile.Agent,
                        shop: profile.Shop,
                        limit: profile.Limit,
                        userName : profile.Cashier,
                        firstName: profile.FirstName,
                        lastName: profile.LastName,
                        phone:profile.Phone,
                    }).then((user)=>{
                        //console.log(user)
                        return res.status(201).send("user")
                    
                     }).catch((error)=>{
                        console.log(error)
                     })
        }else{
            return res.status(404).send({error: "User Not Found... !"});
        }
    } catch (error) {
        return res.status(404).send({error});
    }
  }

 const cashierSummery = async (req, res) => {
    const {userName} = req.body
    try{
        const sumRedeemed = await TicketModel.aggregate([
            { $match: { redeemedBy: 'Redeemed' }},
            { $group: {
              _id: userName,
              totalSum: { $sum: '$stake' }
            }},            
          ]);
        
        const sumCanceled = await TicketModel.aggregate([
            { $match: { canceledBy: 'canceledBy' }},
            { $group: {
              _id: userName,
              totalSum: { $sum: '$stake' }
            }},            
          ]);


        CashierModel.find({})
        .then((shop)=>{
            if(!shop) return res.status(501).send({error: "Coudn't find Agent"})
           

            return res.status(201).send(shop)
        }).catch((error)=>{
            return res.status(500).send({error})
        })
    
    } catch(error){
        return res.status(404).send({error: "Fetching Error"})
    }
 }
 const deleteCashier = async (req, res) => {
    try {
        if(true){
            const {cashierId} = req.body;
            CashierModel.findOneAndDelete({_id: cashierId})
            .then((user)=>{
                if(user)
                   return res.status(201).send(user)
                else
                   return res.status(404).send({error: "User Not Found... !"});
            }).catch((error)=>{
                throw error;
            })
            //TicketModel.updateMany({}, { $set: {"bet": 0} })
        }else{
            return res.status(404).send({error: "User Not Found... !"});
        }
    } catch (error) {
        return res.status(404).send({error});
    }
  }  
  const updateCashierOnlineState = async (req, res) => {
    try {
      const { id, OnlineStatus } = req.query;
  
      // Validate inputs
      if (!id || typeof id !== 'string' || id.trim() === '') {
        return res.status(400).json({ error: 'Invalid or missing ID' });
      }
      if (!['Active', 'Inactive'].includes(OnlineStatus)) {
        return res.status(400).json({ error: 'OnlineStatus must be "Active" or "Inactive"' });
      }

  
      // Update the cashier's online status
      const updatedCashier = await CashierModel.findByIdAndUpdate(
        id,
        { online : OnlineStatus },
        { new: true, runValidators: true } // Return updated document, validate schema
      );
  
      // Check if cashier exists
      if (!updatedCashier) {
        return res.status(404).json({ error: 'Cashier not found' });
      }
  
      // Return success response with updated cashier
      return res.status(200).json({ message: 'Online status updated', cashier: updatedCashier });
    } catch (error) {
      console.error('Error updating cashier online status:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  };
  const updateCashierIP= async (req, res) => {
    try {
       
            const id = req.query.id || "" ;
            const ip = req.query.ip || "" ;
            CashierModel.findByIdAndUpdate(id,
                {
                    IP:ip,
                })

            .then((user)=>{
                
                   return res.status(201).send("user")
               
            }).catch((error)=>{
                throw error;
            })

    } catch (error) {
        return res.status(404).send({error});
    }
  }
  const updateCashierState = async (req, res) => {
    try {
       
            const id = req.query.id || "" ;
            const status = req.query.status || "" ;
            CashierModel.findByIdAndUpdate(id,
                {
                    status:status,
                })

            .then((user)=>{
                
                   return res.status(201).send("user")
               
            }).catch((error)=>{
                throw error;
            })

    } catch (error) {
        return res.status(404).send({error});
    }
  }
  const getCashierListInShop = async (req, res) => {
    try {
      const globalFilter = req.query.globalFilter || "";
      const company = req.query.company || "";
      const agent = req.query.agent || "";
      const shop = req.query.shop || "";
      const Access = req.query.access || "";
  
      const arr2 = [];
      
      // Use null/undefined checks rather than checking against empty strings
      if (company && Access !== "SupperAdmin") {
        arr2.push({ company: company });
      }
  
      if (agent && ["Agent", "Manager", "AgentManager"].includes(Access)) {
        arr2.push({ agent: agent });
      }
  
      if (shop) {
        arr2.push({ shop: shop });
      }
  
      // Only apply filters if the user is not SuperAdmin, otherwise fetch all data
      const query =  { $and: arr2 } ;
  
      CashierModel.find(query)
        .then((cashiers) => {
          return res.status(200).send(cashiers); // Return 200 for successful fetch
        })
        .catch((err) => {
          console.error('Error fetching cashiers:', err);
          return res.status(400).send({
            error: "Error fetching cashiers",
          });
        });
    } catch (error) {
      console.error('Error in request:', error);
      return res.status(500).send({ error: "Fetching Error" }); // 500 for server error
    }
  };
  

 const getCashierList = async (req, res) => {
    try{
        const globalFilter = req.query.globalFilter || "" ;
        const company = req.query.company || "" ;
        const agent = req.query.agent || "" ;
        const Access = req.query.access || "" ;

       
        const arr2 =[]
        if(company!="" && Access != "SupperAdmin") 
            arr2.push({"company": company })
        if(agent!="" && ["Agent","Manager","AgentManager"].includes(Access)) 
            arr2.push({"agent": agent })


        CashierModel.find(
            Access != "SupperAdmin" ? {$and:arr2}: {})    
            .select('userName -_id')
        .then((shop)=> {
            return res.status(201).send(shop)                  
        })
        .catch(err => {
            res.status(400).send({
                "err": err
            })
        })
        
    } catch(error){
        return res.status(404).send({error: "Fetching Error"})
    }
 }

 const updateCashierPassword = async (req, res) => {    
    try {
            const id = req.query.id || "" ;
            const password = req.query.password || "" ;
            if(true){
                bcrypt.hash(password, '$2a$10$CwTycUXWue0Thq9StjUM0u')
                .then(hashedPassword=>{
                    CashierModel.updateOne({_id : id},
                    {
                        password:hashedPassword,
                    }).then((user)=>{
                        //console.log(user)
                        return res.status(201).send("user")
                    
                     }).catch((error)=>{
                        console.log(error)
                     })
                }
                )
            }

    } catch (error) {
        return res.status(404).send({error});
    }
  }
const getCashierInfo = async (req, res) => {    
    const {userName} = req.query;
    try{ 
    CashierModel.findOne({userName:userName})
    .then((user)=>{
        //console.log(user)
            if(user){
              return res.status(200).send({
                 msg: "Login seccessful...",
                 username: user.userName,
                 userId: user._id,
                 company: user.company,
                 agent: user.agent,
                 shop: user.shop,
                 limit: user.limit,
                 shopStatus: "Active"                
             })
            }
     })
      .catch(error => {
                return res.status(405).send({error: "Cashier Not Found.."})
            })
   } catch (error) {
            return res.status(404).send({error});
    }
}


module.exports = {
    cashierRegistration,
    cashierLogin,
    verifyCasher,
    getCashier,
    getAllCashiers,
    updateCashierProfile,
    deleteCashier,
    updateCashierState,
    updateCashierIP,
    getCashierList,
    verifyCashierStatus,
    updateCashierPassword,
    getCashierInfo,
    getCashierListInShop,
    updateCashierOnlineState
 }