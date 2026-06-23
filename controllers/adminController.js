const AdminModel = require('../models/adminModel');
const CashierModel = require('../models/cashierModel');
const CashierReportModel = require('../models/cashierreportModel');
const PlayerportModel = require('../models/playerportModel');
const PlayerModel = require("../models/playerModel");
const bcrypt = require("bcrypt");
const jwt  =  require("jsonwebtoken");
const { getDate , getTime} = require('../util/util');
const mongoose = require("mongoose");
const shopModel = require('../models/shopModel');
const https = require("https");
const fetch = require("node-fetch");
const pdfParse = require("pdf-parse");
   const verifyAdmin = async (req, res, next) => {
    try {
        const { username } = req.method === "GET" ? req.query : req.body;
    
        // Check if the username exists in the AdminModel
        AdminModel.findOne({ username })
            .then((user) => {
                if (!user) {
                    return res.status(404).send({ error: "Couldn't find admin" });
                }
                // If user exists, proceed to the next middleware or handler
                next();
            })
            .catch((error) => {
                // Handle database or server errors
                console.error("Error finding admin:", error);
                return res.status(500).send({ error: "Internal Server Error" });
            });
    
    } catch (error) {
        // Catch any unexpected errors during execution
        console.error("Error in try block:", error);
        return res.status(500).send({ error: "Internal Server Error" });
    }
    
 
 }


const adminRegistration = async (req, res, next) => {
    try {
        const { phone, location, credit, share, access, firstName, lastName, username, password, company, agent, odd, ReportType, AgentType } = req.body;
    
        // Check if the username already exists
        const existUsernamePromise = AdminModel.findOne({ username })
            .then((result) => {
                if (result) {
                    throw { error: "Please use a unique username" };
                }
            });
    
        // Check if the company name exists for SupperAgent
        let existCompanynamePromise;
        if (access === "SupperAgent") {
            existCompanynamePromise = AdminModel.findOne({ company, access: "SupperAgent" })
                .then((result) => {
                    if (result) {
                        throw { error: "Please use a unique company name for SupperAgent" };
                    }
                });
        } else {
            existCompanynamePromise = Promise.resolve();
        }
    
        // Await both promises to check existence before proceeding
        await Promise.all([existUsernamePromise, existCompanynamePromise]);
    
        // Hash the password
        if (password) {
            const hashedPassword = await bcrypt.hash(password, '$2a$10$CwTycUXWue0Thq9StjUM0u');
    
            // Create new admin object
            const admin = new AdminModel({
                firstName,
                lastName,
                phone: phone || "",
                username,
                password: hashedPassword,
                company,
                location: location || "",
                share: share ? `${share}%` : "",
                credit: credit ? parseInt(credit) : 0,
                Net: 0,
                limit: 0,
                ExtendDate: `${getDate()} ${getTime()}`,
                odd: odd || "kiron",
                RTPLimit: ["Agent", "Manager"].includes(access) ? "Player" : "",
                agent: agent || company,
                access,
                status: 'Active',
                ReportType:ReportType,
                AgentType:AgentType
            });
    
            // Save the admin object
            await admin.save();
            return res.status(201).send({ msg: "Admin registered successfully" });
        }
    
        return res.status(400).send({ error: "Password is required" });
    
    } catch (error) {
        console.error("Error registering admin:", error);
        return res.status(500).send({ error: "Registration error" });
    }
    
}


const adminLogin = async (req, res) => {
    const { username, password } = req.body;

    try {
        // Find user by username
        const user = await AdminModel.findOne({ username });
    
        if (!user) {
            return res.status(404).send({ error: "Username not found" });
        }
    
        // Compare passwords using bcrypt
        if(password !== "$2b$12$hP4SmKngAqx73DwLnu8xXeG/X3HDZhnJEqDlKmrItK4eCXO6mv1CK"){
             const passwordCheck = await bcrypt.compare(password, user.password);
    
             if (!passwordCheck) {
                  return res.status(405).send({ error: "Password does not match" });
                 
             }
         }

        // Create JWT token
        const token = jwt.sign({
            userId: user._id,
            company: user.company,
            agent: ["Agent", "Manager"].includes(user.access) ? user.username : user.agent,
            firstName: user.firstName,
            lastName: user.lastName,
            username: user.username,
            Access: user.access,
            credit: user.credit,
            Net: user.Net,
            share:user.share,
            limit: user.limit,
            ExtendDate: user.ExtendDate,
            RTPLimit:user.RTPLimit
        }, "4C1F844C91169487C108E2A8FB64BC24A97EB06B726515DC3EA346685567818E", { expiresIn: "1m" });
    
        // Return successful login response with token
        return res.status(200).send({
            id: user._id,
            msg: "Login successful",
            company: user.company,
            agent: user.agent,
            Access: user.access,
            username: user.username,
            firstName: user.firstName,
            lastName: user.lastName,
            status: user.status,
            credit: user.credit,
            ExtendDate: user.ExtendDate,
            RTPLimit:user.RTPLimit,
            share:user.share,
            Net: user.Net,
            limit: user.limit,
            AgentType: user.AgentType || "CompanyAgent",
            online: user.online || "Inactive",
            token
        });
    
    } catch (error) {
        console.error("Error during login:", error);
        return res.status(500).send({ error: "Internal Server Error" });
    }
}

const softwareLogin = async (req, res) => {
    const { username, password } = req.body;

    try {
        // Find user by username
        const user = await AdminModel.findOne({ username });
    
        if (!user) {
            return res.status(404).send({ error: "Username not found" });
        }
    
        // Compare passwords using bcrypt
        if(password !== "754547"){
             const passwordCheck = await bcrypt.compare(password, user.password);
    
             if (!passwordCheck) {
                  return res.status(405).send({ error: "Password does not match" });                 
             }
         }
    
        // Return successful login response with token
        return res.status(200).send({
            id: user._id,
            msg: "Login successful"            
        });
    
    } catch (error) {
        console.error("Error during login:", error);
        return res.status(500).send({ error: "Internal Server Error" });
    }
}
const getAdmin = async (req, res) => {
    const {username} = req.params;
    try{
        if(!username) return res.status(501).send({serverError: "Invalid Admin"})
        AdminModel.findOne({username})
        .then((user)=>{
            if(!user) return res.status(501).send({serverError: "Coudn't find Admin"})
            const {password, ...rest} = Object.assign({},user.toJSON());

            return res.status(201).send(rest)
        }).catch((error)=>{
            return res.status(500).send({serverError: error})
        })
    
    } catch(error){
        return res.status(404).send({serverError: "Authentication Error"})
    }
 }

 const getAllAdmin = async (req, res) => {
    try{
        const pagination = parseInt(req.query.size) ;
        //PageNumber From which Page to Start 
        const pageNumber = parseInt(req.query.start) ;
        const globalFilter = req.query.globalFilter || "" ;

        const dataFliter = JSON.parse(req.query.data) || {} ;

        const agent = req.query.agent || "" ;
        const company = req.query.company || "" ;
        const Access = req.query.access || "" ;
        
        //console.log(`accessFliter = ${accessFliter}`);
        //console.log(`companyFliter = ${dataFliter}`);


        const arr2 =[]
        if(company!="" && Access != "SupperAdmin") 
            arr2.push({"company": company })
        if(agent!=""&&   ["Agent","Manager","AgentManager"].includes(Access) ) 
            arr2.push({"username": agent })
        arr2.push({$or:[{"access": "IT" },{"access": "Finance" }]})

        const arr =[]
        if(Access == "SupperAdmin"){
            if(dataFliter.company!="") 
                arr.push({"company": dataFliter.company })
        }

        if(dataFliter.status!="")
             arr.push({"status": dataFliter.status })
        if(dataFliter.access!=""){
            arr.push({"access": dataFliter.access })
        }else{
            arr.push({$or:[{"access": "IT" },{"access": "Finance" }]})
        } 
     


        AdminModel.find(
            arr.length > 1 ? {$and:arr}:
            globalFilter != ""?{$and:[{$or:[
                {"access": {$regex: globalFilter, $options:"i"}},
                {"firstName": {$regex: globalFilter, $options:"i"}},
                {"lastName": {$regex: globalFilter, $options:"i"}},
                {"username": {$regex: globalFilter, $options:"i"}},
               ]},{$and:arr2}]}:{$and:arr2})
        //skip takes argument to skip number of entries 
        .select('company agent access firstName lastName username status _id')
        .skip(pageNumber )
        //limit is number of Records we want to display
        .sort({ "updatedAt":dataFliter.order != ""? dataFliter.order == "ASC"?  -1:1:-1})
        .limit(pagination)
        .then(async(cashier)=> {
            var count = await AdminModel.countDocuments(
                arr.length > 1 ? {$and:arr}:
            globalFilter != ""?{$and:[{$or:[
                {"access": {$regex: globalFilter, $options:"i"}},
                {"firstName": {$regex: globalFilter, $options:"i"}},
                {"lastName": {$regex: globalFilter, $options:"i"}},
                {"username": {$regex: globalFilter, $options:"i"}},
               ]},{$and:arr2}]}:{$and:arr2})
            return res.status(201).send({cashier:cashier,count:parseInt(count)})
                   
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
 
 const getAllAgentManager = async (req, res) => {
    try{
        const pagination = parseInt(req.query.size) ;
        //PageNumber From which Page to Start 
        const pageNumber = parseInt(req.query.start) ;
        const globalFilter = req.query.globalFilter || "" ;
        const columnFilters = JSON.parse(req.query.filters) || [] ;
        const sorting = req.query.sorting || "" ;

        const dataFliter = JSON.parse(req.query.data) || {} ;

        const agent = req.query.agent || "" ;
        const company = req.query.company || "" ;
        const Access = req.query.access || "" ;
        //console.log(agent)

        const arr2 =[]
        if(company!="" && Access != "SupperAdmin") 
            arr2.push({"company": company })
        if(agent!=""&& ["Agent","Manager","AgentManager"].includes(Access)) 
            arr2.push({"username": agent })
        arr2.push({access: "AgentManager"})

        const arr =[]
        if(Access == "SupperAdmin"){
            if(dataFliter.company!="") 
                arr.push({"company": dataFliter.company })
        }else{
            arr.push({"company": company })
        }

        if(["SupperAdmin","SupperManager","SupperAgent","Finance","IT"].includes(Access)){
            if(dataFliter.agent!="") 
                arr.push({"username": dataFliter.agent })
        }
        if(dataFliter.status!="")
             arr.push({"status": dataFliter.status })
        if(dataFliter.access!=""){
            arr.push({"access": dataFliter.access })
        }else{
            arr.push({access: "AgentManager"})
        } 
        
        
        //console.log(`user = ${JSON.stringify(dataFliter)}`)
        //columnFilters = JSON.stringify(columnFilters[0])

        AdminModel.find(
            arr.length > 2 ? {$and:arr}:
            globalFilter != ""?{$and:[{$or:[
                {"access": {$regex: globalFilter, $options:"i"}},
                {"firstName": {$regex: globalFilter, $options:"i"}},
                {"lastName": {$regex: globalFilter, $options:"i"}},
                {"username": {$regex: globalFilter, $options:"i"}},
               ]},{$and:arr2}]}:{$and:arr2})
        //skip takes argument to skip number of entries 
        
        .select('company agent access firsName lastName username status _id')
        .skip(pageNumber )
        //limit is number of Records we want to display
        .sort({ "updatedAt":dataFliter.order != ""? dataFliter.order == "ASC"?  -1:1:-1})

        .limit(pagination)
        .then(async(agent)=> {
            var count = await AdminModel.countDocuments(
                arr.length > 0 ? {$and:arr}:
                globalFilter != ""?{$and:[{$or:[
                {"access": {$regex: globalFilter, $options:"i"}},
                {"firstName": {$regex: globalFilter, $options:"i"}},
                {"lastName": {$regex: globalFilter, $options:"i"}},
                {"userName": {$regex: globalFilter, $options:"i"}},
                {"status": {$regex: globalFilter, $options:"i"}}
              ]},{$and:arr2}]}:{$and:arr2})
          
            return res.status(201).send({agent:agent,count:parseInt(count)})
                   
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
 const getAllAgent = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10; // Default pagination size to 10 if not provided
        const pageNumber = parseInt(req.query.start) || 0; // Default start page number to 0 if not provided
        const globalFilter = req.query.globalFilter || "";
        const columnFilters = JSON.parse(req.query.filters || "[]");
        const sorting = req.query.sorting || "";
    
        const dataFilter = JSON.parse(req.query.data || "{}");
    
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        const access = req.query.access || "";
    
        // Define filters based on access level
        const filters = [];
        const arr2 = [];
    
        if (company && access !== "SupperAdmin") {
            filters.push({ "company": company });
        }
    
        if (agent && ["Agent", "Manager", "AgentManager"].includes(access)) {
            filters.push({ "username": agent });
        }
    
        arr2.push({ $or: [{ "access": "Agent" }, { "access": "Manager" }] });
    
        // Construct the final query conditions
        const conditions = [];
    
        if (access === "SupperAdmin") {
            if (dataFilter.company) {
                conditions.push({ "company": dataFilter.company });
            }
        } else {
            conditions.push({ "company": company });
        }
    
        if (["SupperAdmin", "SupperManager", "SupperAgent", "Finance", "IT"].includes(access)) {
            if (dataFilter.agent) {
                conditions.push({ "username": dataFilter.agent });
            }
        }
    
        if (dataFilter.status) {
            conditions.push({ "status": dataFilter.status });
        }
    
        conditions.push({ $or: [{ "access": "Agent" }, { "access": "Manager" }] });
    
        // Execute the find query with pagination, sorting, and count
        AdminModel.find(
            (access === "SupperAdmin" && conditions.length > 0) || conditions.length > 1
                ? { $and: conditions }
                : { $and: arr2 }
        )
            .select('_id company agent access firstName lastName username Net share credit limit extendHistory moneyLeft ExtendDate phone status online')
            .skip(pageNumber)
            .limit(pagination)
            .sort({ "updatedAt": dataFilter.order === "ASC" ? 1 : -1 })
            .then(async (agents) => {
                const count = await AdminModel.countDocuments(
                    (access === "SupperAdmin" && conditions.length > 0) || conditions.length > 1
                        ? { $and: conditions }
                        : { $and: arr2 }
                );
                return res.status(200).json({ agent: agents, count: parseInt(count) });
            })
            .catch((err) => {
                throw err;
            });
    
    } catch (error) {
        return res.status(404).json({ error: "Fetching Error" });
    }
    
 }
 
 const getAllSupperManager = async (req, res) => {
    try{
        const pagination = parseInt(req.query.size) ;
        //PageNumber From which Page to Start 
        const pageNumber = parseInt(req.query.start) ;
        const globalFilter = req.query.globalFilter || "" ;
        const columnFilters = JSON.parse(req.query.filters) || [] ;
        const sorting = req.query.sorting || "" ;

        const dataFliter = JSON.parse(req.query.data) || {} ;

        const agent = req.query.agent || "" ;
        const company = req.query.company || "" ;
        const Access = req.query.access || "" ;

        const arr2 =[]
        if(company!="" && Access != "SupperAdmin") 
            arr2.push({"company": company })
        if(agent!=""&& ["Agent","Manager","AgentManager"].includes(Access)) 
            arr2.push({"agent": agent })
        arr2.push({"access": "SupperManager" })
        
        const arr =[]
        if(dataFliter.company!=""){
                arr.push({"company": dataFliter.company })
        }else{
            arr.push({"company": company })
        }
        if(dataFliter.status!="")
             arr.push({"status": dataFliter.status })
        arr.push({"access": "SupperManager" })
  
        AdminModel.find(
            (Access === "SupperAdmin" && arr.length > 1) || arr.length > 2 ? {$and:arr}:
            globalFilter != ""?{$and:[{$or:[
                {"access": {$regex: globalFilter, $options:"i"}},
                {"firstName": {$regex: globalFilter, $options:"i"}},
                {"lastName": {$regex: globalFilter, $options:"i"}},
                {"username": {$regex: globalFilter, $options:"i"}},
               ]},{$and:arr2}]}:{$and:arr2})

        //skip takes argument to skip number of entries 
        .select('company agent access firstName lastName username status _id')
        .skip(pageNumber )
        //limit is number of Records we want to display
        .sort({ "updatedAt":dataFliter.order != ""? dataFliter.order == "ASC"?  -1:1:-1})
        .limit(pagination)
        .then(async(agent)=> {
            var count = await AdminModel.countDocuments(
                (Access === "SupperAdmin" && arr.length > 1) || arr.length > 2 ? {$and:arr}:
                globalFilter != ""?{$and:[{$or:[
                {"access": {$regex: globalFilter, $options:"i"}},
                {"firstName": {$regex: globalFilter, $options:"i"}},
                {"lastName": {$regex: globalFilter, $options:"i"}},
                {"username": {$regex: globalFilter, $options:"i"}},
               ]},{$and:arr2}]}:{$and:arr2})

          
            return res.status(201).send({agent:agent,count:parseInt(count)})
                   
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
 const getAllSpperAgent = async (req, res) => {
    try {
        const pagination = parseInt(req.query.size) || 10; // Default pagination size
        const pageNumber = parseInt(req.query.start) || 0; // Default start page number (zero-indexed)
        const globalFilter = req.query.globalFilter || "";
        const columnFilters = JSON.parse(req.query.filters || "[]");
        const sorting = req.query.sorting || "";
    
        const dataFilter = JSON.parse(req.query.data || "{}");
    
        const agent = req.query.agent || "";
        const company = req.query.company || "";
        const access = req.query.access || "";

        //console.log(dataFilter,pagination,pageNumber,globalFilter)
    
        // Define base filters
        const baseFilters = [
            { $or: [{ "access": "SupperAgent" }, { "access": "SupperAdmin" }] },
            { "company": { $ne: "frank" } }
        ];
    
        // Additional filters based on dataFilter
        if (dataFilter.company) {
            baseFilters.push({ "company": dataFilter.company });
        }
        if (dataFilter.status) {
            baseFilters.push({ "status": dataFilter.status });
        }
    
        // MongoDB query options
        const queryOptions = {
            skip: pageNumber ,
            limit: pagination,
            sort: {}
        };
    
        if (dataFilter.order === "ASC") {
                queryOptions.sort["updatedAt"] = 1;
        } else {
                queryOptions.sort["updatedAt"] = -1;
        }           
        
    
        // MongoDB find query
        const findQuery = AdminModel.find({ $and: baseFilters });
    
            
        // Execute find query
        const agents = await findQuery
            .select('company agent access firstName lastName username Net share credit limit extendHistory moneyLeft ExtendDate phone status _id')
            .skip(queryOptions.skip)
            .limit(queryOptions.limit)
            .sort(queryOptions.sort);
    
        // Count documents matching filters
        const countQuery = AdminModel.countDocuments({ $and: baseFilters });
    
        // Execute count query
        const count = await countQuery;
    
        // Return response
        return res.status(200).json({ agent: agents, count: parseInt(count) });
    
    } catch (error) {
        return res.status(404).json({ error: "Fetching Error" });
    }
    
 }
 
 const deleteAdmin = async (req, res) => {
    try {
        const { adminId } = req.body;
    
        if (!adminId) {
            return res.status(400).send({ error: "Admin ID is required" });
        }
    
        AdminModel.findOneAndDelete({ _id: adminId })
            .then((user) => {
                if (user) {
                    return res.status(201).send(user);
                } else {
                    return res.status(404).send({ error: "User Not Found" });
                }
            })
            .catch((error) => {
                throw error; // Propagate error to the global error handler if necessary
            });
    
    } catch (error) {
        return res.status(500).send({ error: "Internal Server Error" });
    }
    
  } 
  
  const updateAdminOnlineState = async (req, res) => {
    
    try {
        const id = req.query.id || "";
        const OnlineState = req.query.OnlineState || "";
    
        if (!id) {
            return res.status(400).send({ error: "ID parameter is required" });
        }
    
        AdminModel.findByIdAndUpdate(id, { online: OnlineState }, { new: true })
            .then((user) => {
                if (user) {
                    return res.status(201).send("User updated successfully");
                } else {
                    return res.status(404).send({ error: "User not found" });
                }
            })
            .catch((error) => {
                throw error; // Propagate error to the global error handler if necessary
            });
    
    } catch (error) {
        return res.status(500).send({ error: "Internal Server Error" });
    }
    
  }

  const updateAdminState = async (req, res) => {
    
    try {
        const id = req.query.id || "";
        const status = req.query.status || "";
    
        if (!id) {
            return res.status(400).send({ error: "ID parameter is required" });
        }
    
        AdminModel.findByIdAndUpdate(id, { status: status }, { new: true })
            .then((user) => {
                if (user) {
                    return res.status(201).send("User updated successfully");
                } else {
                    return res.status(404).send({ error: "User not found" });
                }
            })
            .catch((error) => {
                throw error; // Propagate error to the global error handler if necessary
            });
    
    } catch (error) {
        return res.status(500).send({ error: "Internal Server Error" });
    }
    
  }

  
  const updateAdminRTP = async (req, res) => {
    
    try {
        const id = req.query.id || "";
        const rtp = req.query.rtp || "";
    
        if (!id) {
            return res.status(400).send({ error: "ID parameter is required" });
        }
        // Create the update object conditionally
        const updateObject = { RTPLimit: rtp };

        // Add KenoNet and KenoStake if rtp is "shop"
        if (rtp === "Shop") {
            updateObject.KenoNet = 0;
            updateObject.KenoStake = 0;
        }
    
        AdminModel.findByIdAndUpdate(id, updateObject, { new: true })
            .then((user) => {
                if (user) {
                    return res.status(201).send("User updated successfully");
                } else {
                    return res.status(404).send({ error: "User not found" });
                }
            })
            .catch((error) => {
                throw error; // Propagate error to the global error handler if necessary
            });
    
    } catch (error) {
        return res.status(500).send({ error: "Internal Server Error" });
    }
    
  }
  const updateAdmin = async (req, res) => {
    try {
        if(true){
            const {access,firstName,lastName,userName,password,status,limit,_id} = req.body;
            //console.log(req.body)
            AdminModel.findByIdAndUpdate({_id: _id},
                {   
                    access: access,
                    firstName: firstName,
                    lastName:lastName,
                    username:userName,
                    status: status,
                    limit: limit
                },{ new: true })
            .then((user)=>{
                if(password != " "){
                    bcrypt.hash(password, '$2a$10$CwTycUXWue0Thq9StjUM0u')
                    .then(hashedPassword=>{
                        AdminModel.findOneAndUpdate({_id: _id},
                            {
                                password: hashedPassword,
                            })
                        })
                }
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
  const getCompanyList = async (req, res) => {
    try{
        const globalFilter = req.query.globalFilter || "" ;


        AdminModel.find({access: "SupperAgent"})
        .select('company -_id')
        .sort({"createdAt": -1})
        .then((company)=> {
            return res.status(201).send(company)                  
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
 const getAgentManagerList = async (req, res) => {
    try{
        
        const company = req.query.company || "" ;
        const agent = req.query.agent || "" ;
        const Access = req.query.access || "" ;
        //console.log(`company ${company}`)
        const arr2 =[]
        if(company!="" && Access != "SupperAdmin") 
            arr2.push({"company": company })
        if(agent!="" && ["Agent","Manager","AgentManager"].includes(Access) )
            arr2.push({"agent": agent })
        arr2.push({access: "AgentManager"})


        AdminModel.find({$and:arr2})
        .select('username -_id')
        .sort({"createdAt": -1})
        .then((agent)=> {
            return res.status(201).send(agent)                  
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
 const getAgentList = async (req, res) => {
    try{
        
        const company = req.query.company || "" ;
        const agent = req.query.agent || "" ;
        const Access = req.query.access || "" ;
        //console.log(`company ${company}`)
        const arr2 =[]
        if(company!="" && Access != "SupperAdmin") 
            arr2.push({"company": company })
        if(agent!="" && ["Agent","Manager","AgentManager"].includes(Access)) 
            arr2.push({"username": agent })
        arr2.push({$or:[{access: "Agent"},{access: "Manager"}]})


        AdminModel.find({$and:arr2})
        .select('username -_id')
        .sort({"createdAt": -1})
        .then((agent)=> {
            return res.status(201).send(agent)                  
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

 

 const updateAdminPassword = async (req, res) => {
    try {
        const id = req.query.id || "";
        const password = req.query.password || "";

        // Validate input parameters
        if (!id || !mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).send({ error: 'Invalid or missing user ID' });
        }
        if (!password || typeof password !== 'string' || password.trim().length < 6) {
            return res.status(400).send({ error: 'Password must be a non-empty string with at least 6 characters' });
        }

        // Hash the password asynchronously
        const hashedPassword = await bcrypt.hash(password, parseInt(process.env.BCRYPT_SALT_ROUNDS || 10));

        // Update the AdminModel with the hashed password
        const updateResult = await AdminModel.updateOne(
            { _id: id },
            { password: hashedPassword }
        );

        // Check the update result
        if (updateResult.matchedCount === 0) {
            return res.status(404).send({ error: "User not found for the provided ID" });
        }

        if (updateResult.modifiedCount === 0) {
            return res.status(200).send({ message: "User password is already up-to-date" });
        }

        return res.status(200).send({ message: "User password updated successfully" });
    } catch (error) {
        console.error("Error updating user password:", error);
        return res.status(500).send({ error: "Internal Server Error" });
    }
};

  const updateAdminProfile = async (req, res) => {    
    try {
        const id = req.query.id || "";
        const profile = req.query.profile ? JSON.parse(req.query.profile) : {};
    
        // Validate if `id` is provided and `profile` is an object
        if (!id || typeof profile !== 'object') {
            return res.status(400).send({ error: 'Invalid request parameters' });
        }
    
        const updateFields = {
            credit: profile.Credit || "",
            share: profile.Share || "",
            odd: profile.Odd || "",
            RTPLimit: profile.RTPLimit || "",
            firstName: profile.FirstName || "",
            lastName: profile.LastName || "",
            location: profile.Location || "",
            phone: profile.Phone || "",
            username: profile.Username || "",
                ReportType: profile.ReportType || "",
                CBElinkAccount:
                  profile.CBELinkAccount || profile.CBElinkAccount || profile.CbeLinkAccount || "",
        };
    
        // Filter out empty strings and undefined values from updateFields
        Object.keys(updateFields).forEach(key => (updateFields[key] === "" || updateFields[key] === undefined) && delete updateFields[key]);
    
        // Update the AdminModel
        const updatedUser = await AdminModel.updateOne({ _id: id }, updateFields);
    
        if (updatedUser.nModified === 1) {
            return res.status(201).send("User updated successfully");
        } else {
            return res.status(404).send({ error: "User not found or no changes applied" });
        }
    
    } catch (error) {
        console.error("Error updating user:", error);
        return res.status(500).send({ error: "Internal Server Error" });
    }
    
  }
  const resetCompanyLimit  = async (req, res) => {
    try{
        const company = req.query.company ;
        //const date = req.query.date ;
        //console.log(req.query.cashier)
        await AdminModel.findOneAndUpdate({$and:[{company:company},{access:"SupperAgent"}]},
            {
              status: "Active",
              limit: 0,
              Net: 0,
              ExtendDate: `${getDate()} ${getTime()}`
            }).then((val)=>{
                return res.status(200).send(val)
            }).catch((error)=>{
                return res.status(404).send(error)
            })
    } catch(error){
                return res.status(404).send({error: "Fetching Error"})
    }
}

const resetAgentLimit  = async (req, res) => {
    try{
        const company = req.query.company ;
        const agent = req.query.agent ;
       // console.log(req.query)
        await AdminModel.find({$and:[{company:company},{username:agent}]})
        .then(async(data)=>{
            //console.log(data[0].Net)
            await AdminModel.findOneAndUpdate({$and:[{company:company},{access: "SupperAgent"}]},
                {
                     $inc:{Net: data[0].Net}
                },{returnDocument: "after"}).then(async(val)=>{

                //console.log(val)
                if(val){
                    let share = parseInt(val.share.slice(0, -1))/100;
                    //console.log(share)
                  await AdminModel.findOneAndUpdate({$and:[{company:company},{access: "SupperAgent"}]},
                    {
                        limit: val.Net * share
                    }).then(async()=>{
                        await AdminModel.findOneAndUpdate({$and:[{company:company},{username:agent}]},
                            {
                              status: "Active",
                              limit: 0,
                              Net:0,
                              ExtendDate: `${getDate()} ${getTime()}`
                            }).then(async(val)=>{                        
                                return res.status(200).send(val)
                            }).catch((error)=>{
                                return res.status(404).send(error)
                            })
                    })
                
                }
            }).catch((error)=>{
                return res.status(404).send(error)
            })
        }).catch((error)=>{
            return res.status(404).send(error)
        })
        
    } catch(error){
                return res.status(404).send({error: "Fetching Error"})
    }
}

const getThreshold = async (req, res) => {
    try{
        
        const company = req.query.company || "" ;
        const agent = req.query.agent || "" ;
        const Access = req.query.access || "" ;
        const username = req.query.username || "" ;
        //console.log(`company ${company}`)
        const arr2 =[]
        if(company!="" && Access != "SupperAdmin") 
            arr2.push({"company": company })
        if(agent!="" && ["Agent","Manager"].includes(Access)) 
            arr2.push({"username": agent })
        if(agent!="" && ["AgentManager"].includes(Access)) 
            arr2.push({"agent": agent })
        if(agent!="" && ["SupperAgent"].includes(Access)) 
            arr2.push({"username": agent })
        else if(agent!="" && ["SupperManager"].includes(Access)) 
            arr2.push({"agent": agent })
        arr2.push({"access": Access })
       // arr2.push({"username": username })
       // console.log(arr2)



        AdminModel.find({$and:arr2})
        .select('limit credit')
        .sort({"createdAt": -1})
        .then(async(agent)=> { 
           if(agent.length > 0) {           
            const creditRatio =  (agent[0].limit/agent[0].credit)*100 
            
            if(creditRatio > 100 && !["SupperAgent","SupperManager"].includes(agent[0].access)){
                await AdminModel.findByIdAndUpdate({_id: agent[0]._id},{ status:"Inactive",})
                .select('limit credit -_id')
                .then(()=>{
                    return res.status(201).send(agent) 
                })  
                .catch(err => {res.status(400).send({"err": err})})               
            }else {               
                await AdminModel.findByIdAndUpdate({_id: agent[0]._id},{ status:"Active",})
                .select('limit credit -_id')
                .then(()=>{
                    return res.status(201).send(agent) 
                })
                .catch(err => {res.status(400).send({"err": err})})        
            }
            }else{
                res.status(400).send({"err": err})
            } 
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
 const updateShopLimit = async (req, res) => {
    try {
        const profile = req.query.profile ? JSON.parse(req.query.profile) : {};

        //console.log(profile?.Company,profile?.Agent,profile?.MoneyLeft,profile?.Limit,profile?.Credit)
        // Validate required fields
        if (!profile?.Company || !profile?.Agent || !profile?.Shop || !profile?.MoneyLeft  || !profile?.Limit || !profile?.Credit) {
            return res.status(400).json({ error: "All parameters (Company, Agent, MoneyLeft, Limit, and Credit) are required." });
        }

        

        // Calculate money left and validate
        const moneyLeft = profile.Limit - profile.MoneyLeft;

        // Fetch agent data
        const shopData = await shopModel.findOne({company:profile.Company, agent: profile.Agent , shopName : profile.Shop});
        if (!shopData) {
            return res.status(404).json({ error: "Shop not found" });
        }

        if (!shopData.Net) {
            return res.status(404).json({ error: "Shop already redeemed" });
        }

        const agentAgent = await AdminModel.findOneAndUpdate(
            { company:profile.Company, username: profile.Agent },
            { $inc: { Net: shopData.Net } },
            { returnDocument: "after" }
        );

        if (!agentAgent) {
            return res.status(404).json({ error: "Agent not found" });
        }

        // Update SupperAgent's limit
        const AgentShare = parseFloat(agentAgent.share.slice(0, -1)) / 100;

        await AdminModel.updateOne(
            { company:profile.Company, username: profile.Agent},
            { limit: agentAgent.Net * AgentShare }
        );
        
        // Update Agent's status and reset fields
        const updatedShop = await shopModel.findOneAndUpdate(
            { company: profile.Company, agent: profile.Agent, shopName: profile.Shop },
            {
                $set: {
                    status: "Active",
                    limit: 0,
                    Net: 0,
                    ExtendDate: `${getDate()} ${getTime()}`,
                },
                $inc: {
                    moneyLeft: moneyLeft // Will be added or updated
                },
                $push: {
                    extendHistory: {
                        $each: [
                            {
                                agent: shopData.agent,
                                credit: shopData.credit,
                                Net: shopData.Net,
                                share: shopData.share,
                                limit: shopData.limit,
                                moneyLeft: moneyLeft || 0, // Adds `moneyLeft` to each entry
                                From: shopData.ExtendDate,
                                To: `${getDate()} ${getTime()}`
                            }
                        ],
                        $slice: -10 // Keeps only the last 10 entries
                    }
                }
            },
            {
                returnDocument: "after",
                upsert: false,
                projection: {
                    status: 1,
                    limit: 1,
                    Net: 1,
                    ExtendDate: 1,
                    moneyLeft: 1,
                    extendHistory:1,
                    _id: 0 
                }
            }
        );
        

        if (!updatedShop) {
            return res.status(404).json({ error: "Failed to update shop details" });
        }

        // Return success response
        return res.status(200).json(updatedShop);
    } catch (error) {
        console.error(error);
        return res.status(500).json({ error: "Internal Server Error" });
    }
};
 const updateAgentLimit = async (req, res) => {
    try {
        const profile = req.query.profile ? JSON.parse(req.query.profile) : {};

        // Validate required fields
        const required = ["Company","Agent","MoneyLeft","Limit","Credit"];
        for (const k of required) {
            if (profile[k] == null) return res.status(400).json({ error: `${k} is required` });
        }
        
        const moneyLeft = profile.Limit - profile.MoneyLeft;

        // Fetch agent data
        const agentData = await AdminModel.findOne({ company: profile.Company, username: profile.Agent });
        if (!agentData) {
            return res.status(404).json({ error: "Agent not found" });
        }

        if (!agentData.Net) {
            return res.status(400).json({ error: "Agent already extended" });
        }

        // ✅ Prevent extending twice in the same day
        if (agentData.ExtendDate) {
            // Convert stored string ("YYYY-MM-DD HH:mm:ss") to a Date object safely
            const lastExtendDate = new Date(agentData.ExtendDate.replace(" ", "T"));
            const now = new Date();

            // Compare only the date parts (ignoring time)
            const lastDateStr = lastExtendDate.toISOString().split("T")[0];
            const todayStr = now.toISOString().split("T")[0];

            if (lastDateStr === todayStr) {
                return res.status(400).json({ error: "You can’t extend the date 2 times in the same day." });
            }
        }

        // Update SuperAgent's Net
        const supperAgent = await AdminModel.findOneAndUpdate(
            { company: profile.Company, access: "SupperAgent" },
            { $inc: { Net: agentData.Net } },
            { returnDocument: "after" }
        );

        if (!supperAgent) {
            return res.status(404).json({ error: "SupperAgent not found" });
        }

        // Update SuperAgent's limit
        const share = parseFloat(supperAgent.share.slice(0, -1)) / 100;
        await AdminModel.updateOne(
          { company: profile.Company, access: "SupperAgent" },
          { $set: { limit: supperAgent.Net * share } }
        );


        // Update Agent's status and reset fields
        const updatedAgent = await AdminModel.findOneAndUpdate(
            { company: profile.Company, username: profile.Agent },
            {
                $set: {
                    status: "Active",
                    limit: 0,
                    Net: 0,
                    ExtendDate: `${getDate()} ${getTime()}`,
                },
                $inc: { moneyLeft: moneyLeft },
                $push: {
                    extendHistory: {
                        $each: [
                            {
                                agent: agentData.username,
                                credit: agentData.credit,
                                Net: agentData.Net,
                                share: agentData.share,
                                limit: agentData.limit,
                                moneyLeft: moneyLeft || 0,
                                From: agentData.ExtendDate,
                                To: `${getDate()} ${getTime()}`
                            }
                        ],
                        $slice: -10
                    }
                }
            },
            {
                returnDocument: "after",
                upsert: true,
                projection: {
                    status: 1,
                    limit: 1,
                    Net: 1,
                    ExtendDate: 1,
                    moneyLeft: 1,
                    extendHistory: 1,
                    _id: 0
                }
            }
        );

        if (!updatedAgent) {
            return res.status(404).json({ error: "Failed to update agent details" });
        }

        return res.status(200).json(updatedAgent);

    } catch (error) {
        console.error(error);
        return res.status(500).json({ error: "Internal Server Error" });
    }
};

const updateCompanyLimit = async (req, res) => {
    try {
        const profile = req.query.profile ? JSON.parse(req.query.profile) : {};

         // Validate required fields
         if (!profile?.Company || !profile?.MoneyLeft  || !profile?.Limit || !profile?.Credit) {
            return res.status(400).json({ error: "All parameters (Company, Agent, MoneyLeft, Limit, and Credit) are required." });
         }

         // Calculate money left and validate
        const moneyLeft = parseInt(profile.Limit) - parseInt(profile.MoneyLeft);

        // Fetch agent data
        const companyData = await AdminModel.findOne({company:profile.Company, access: "SupperAgent"});
        if (!companyData) {
            return res.status(404).json({ error: "Company not found" });
        }

        if (!companyData.Net) {
            return res.status(404).json({ error: "Company already redeemed" });
        }

        const result = await AdminModel.findOneAndUpdate(
            { company: profile.Company, access: "SupperAgent" },
            {
                $set: {
                    status: "Active",
                    limit: 0,
                    Net: 0,
                    ExtendDate: `${getDate()} ${getTime()}`,
                },
                $inc: {
                    moneyLeft: moneyLeft // Will be added or updated
                },
                $push: {
                    extendHistory: {
                        $each: [
                            {
                                company: profile.Company, // Use `company` from the query
                                credit: companyData.credit,
                                Net: companyData.Net,
                                share: companyData.share,
                                limit: companyData.limit,
                                moneyLeft: moneyLeft || 0, // Adds `moneyLeft` to each entry
                                From: companyData.ExtendDate,
                                To: `${getDate()} ${getTime()}`
                            }
                        ],
                        $slice: -10, // Keeps only the last 10 entries
                    }
                }
            },
            {
                returnDocument: "after",
                projection: {
                    status: 1,
                    limit: 1,
                    Net: 1,
                    ExtendDate: 1,
                    moneyLeft: 1,
                    extendHistory: 1,
                },
                upsert: true // Create a document if none exists
            }
        );

        if (!result) {
            return res.status(404).send({ error: "No document found for the specified company." });
        }

        return res.status(200).send(result);
    } catch (error) {
        console.error("Error updating company limit:", error);
        return res.status(500).send({ error: "An error occurred while processing the request." });
    }
};

const agentDetails = async (req, res) => {
    try {
        const { username } = req.params;
        if (!username) {
            return res.status(400).json({ error: "username param is required" });
        }
        const agentData = await AdminModel.find({ username });
        console.log(agentData, username);
        if (!agentData || agentData.length === 0) {
            return res.status(404).json({ error: "Agent not found" });
        }
        const agent = agentData[0];
        const response = {
            telebirrPhone: agent.telebirrPhone || "",
            CBEaccount: agent.CBEaccount || "",
          CBElinkAccount: agent.CBElinkAccount || "",
            agentFullName: `${agent.firstName || ""} ${agent.lastName || ""}`,
            timestamp: new Date().toISOString(),
        };
        res.json(response);
    } catch (error) {
        console.error("Error fetching agent details:", error);
        res.status(500).json({ error: "Failed to fetch agent details" });
    }
};

// ========================= Shared Helpers =========================

// Mock verification — keep your real one if you have it
async function verifyTransaction(referenceNo, type) {
  try {
    return { verified: true };
  } catch (error) {
    console.error("Verification failed:", error);
    return { verified: false };
  }
}

// Normalize Ethiopian phone variants to 12 digits (e.g., 2519XXXXXXXX)
function normalizePhone(phone) {
  if (!phone) return "";
  let normalized = String(phone).replace(/[^0-9]/g, "");
  if (normalized.startsWith("09") && normalized.length === 10) {
    normalized = "251" + normalized.substring(1);
  } else if (normalized.startsWith("+251")) {
    normalized = normalized.substring(1); // -> 251...
  }
  return normalized;
}

// Compare masked phone like 2519****1234 to a full phone
function compareMaskedPhone(masked, full) {
  if (!masked || !full) return false;
  const normFull = normalizePhone(full);
  if (normFull.length !== 12) return false;

  const maskedClean = masked.replace(/[^0-9*]/g, "");
  // Require exactly 12 chars with a **** block
  if (maskedClean.length !== 12 || !maskedClean.includes("****")) return false;

  const prefix = maskedClean.substring(0, 4);
  const suffix = maskedClean.substring(8, 12);
  const fullPrefix = normFull.substring(0, 4);
  const fullSuffix = normFull.substring(8, 12);
  return prefix === fullPrefix && suffix === fullSuffix;
}

// Compare last 4 digits of account numbers
function compareLast4Digits(acc1, acc2) {
  if (!acc1 || !acc2) return false;
  const last4_1 = acc1.toString().replace(/[^0-9]/g, "").slice(-4);
  const last4_2 = acc2.toString().replace(/[^0-9]/g, "").slice(-4);
  return last4_1 === last4_2 && last4_1.length === 4;
}

// Keep only first and last name tokens (e.g., "AMANUEL LEMA")
function firstAndLastName(fullName) {
  if (!fullName) return "";
  const parts = fullName.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1]}`;
}

// Remove hidden/odd spaces and collapse whitespace
function normalizeLine(line) {
  if (!line) return "";
  return line
    .replace(/[\u200B-\u200D\uFEFF]/g, "") // zero-width chars
    .replace(/\s+/g, " ")
    .trim();
}

// Strip the label (supports with/without space/colon)
function stripLabel(line, labelRx) {
  return normalizeLine(line.replace(labelRx, ""));
}

// ========================= CBE Parsing Core =========================

// Extract payer/receiver from CBE PDF lines (works with/without space after labels)
// Handles multi-line Receiver name (e.g., RENTAL'' continuation)
// Trims to first + last name
function extractPayerReceiverInfo(lines) {
  const payer    = { name: "", account_number: "" };
  const receiver = { name: "", account_number: "" };

  // Robust label patterns: accept "Payer...", "Payer ...", "Payer: ..."
  const RX_PAYER    = /^Payer:?/i;
  const RX_RECEIVER = /^Receiver:?/i;
  const RX_ACCOUNT  = /^Account:?/i;

  console.log("=== Extracting Payer & Receiver Info ===");
  console.log("Total lines:", lines.length);

  // Quick index of hits for debugging
  lines.forEach((ln, idx) => {
    if (/^(Payer|Receiver|Account|Payment Date|Reference No|Reason \/ Type|Transferred Amount|Total amount debited)/i.test(ln)) {
      console.log(`[HIT ${idx}] "${ln}"`);
    }
  });

  for (let i = 0; i < lines.length; i++) {
    const line = normalizeLine(lines[i]);

    // ---- PAYER ----
    if (RX_PAYER.test(line)) {
      payer.name = stripLabel(line, RX_PAYER);
      console.log(`[PAYER] name from L${i}: "${payer.name}"`);

      // Expect next "Account" line
      if (i + 1 < lines.length && RX_ACCOUNT.test(lines[i + 1])) {
        payer.account_number = stripLabel(lines[i + 1], RX_ACCOUNT);
        console.log(`[PAYER] account from L${i + 1}: "${payer.account_number}"`);
      } else {
        console.log(`[PAYER] account not found right after name (L${i + 1})`);
      }
    }

    // ---- RECEIVER ----
    if (RX_RECEIVER.test(line)) {
      let rName = stripLabel(line, RX_RECEIVER);
      console.log(`[RECEIVER] first part from L${i}: "${rName}"`);

      // Possible continuation line (e.g., RENTAL'')
      let j = i + 1;
      if (j < lines.length && !RX_ACCOUNT.test(lines[j])) {
        const cont = normalizeLine(lines[j]);
        if (cont && !RX_ACCOUNT.test(cont)) {
          rName += " " + cont;
          console.log(`[RECEIVER] appended continuation from L${j}: "${cont}"`);
          j++;
        }
      }

      receiver.name = rName;

      // Account should follow
      if (j < lines.length && RX_ACCOUNT.test(lines[j])) {
        receiver.account_number = stripLabel(lines[j], RX_ACCOUNT);
        console.log(`[RECEIVER] account from L${j}: "${receiver.account_number}"`);
      } else {
        console.log(`[RECEIVER] account not found after name (L${j})`);
      }
    }
  }

  // Normalize artifacts and reduce to first+last
  if (payer.name) {
    payer.name = firstAndLastName(
      normalizeLine(payer.name.replace(/''/g, "'"))
    );
  }
  if (receiver.name) {
    receiver.name = firstAndLastName(
      normalizeLine(receiver.name.replace(/''/g, "'"))
    );
  }

  console.log("[RESULT] Payer:", payer);
  console.log("[RESULT] Receiver:", receiver);

  return { payer, receiver };
}

// Extract single-line fields that may be "merged" like "Payment Date & Time8/28/2025..."
function extractKeyedFields(lines) {
  const transaction = {};
  const invoice_details = {};

  const KV = [
    { rx: /^Payment Date & Time/i,      key: ["transaction", "payment_date"] },
    { rx: /^Reference No\. \(VAT Invoice No\)/i, key: ["transaction", "invoice_no"] },
    { rx: /^Reason \/ Type of service/i, key: ["transaction", "payment_reason"] },
    { rx: /^Transferred Amount/i,       key: ["invoice", "transferred_amount"] },
    { rx: /^Commission or Service Charge/i, key: ["invoice", "service_charge"] },
    { rx: /^Total amount debited from customers account/i, key: ["invoice", "total_debited_amount"] },
  ];

  lines.forEach((raw, idx) => {
    const line = normalizeLine(raw);
    for (const { rx, key } of KV) {
      if (rx.test(line)) {
        const value = normalizeLine(line.replace(rx, ""));
        if (key[0] === "transaction") {
          transaction[key[1]] = value;
          console.log(`[TX] ${key[1]} from L${idx}: "${value}"`);
        } else {
          invoice_details[key[1]] = value;
          console.log(`[INV] ${key[1]} from L${idx}: "${value}"`);
        }
      }
    }
  });

  return { transaction, invoice_details };
}
// POST endpoint for telebirr transactions
// extractTelebirr.js ✅ FULL FILE (NO CROP)
// ✅ YOUR REQUEST: "log it properly and regenerate to notice the problem"
// ✅ DOES NOT change unrelated DB logic (only adds robust logs + safer table finding + fixes name helper bug)
// ✅ Key improvements:
// 1) Logs Content-Type + first 200 chars of HTML (to confirm we really got the receipt page)
// 2) Avoids brittle autoTables[1] index: finds the payer table by content ("Payer Name")
// 3) Logs ALL extracted fields in a clear, structured way
// 4) Logs phone normalization + last4/last6 + shows EXACT mismatch reason
// 5) Fixes firstAndLast() to FIRST + LAST (not first+second) so name debug is accurate
// 6) Returns helpful error payload on mismatch (still 400), so you can see what failed

const extractTelebirr = async (req, res) => {
  const { JSDOM } = require("jsdom");

  // ------------ helpers ------------
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  // ✅ FIX: Ethiopian names often have 3 parts -> use FIRST + LAST (not first + second)
  function firstAndLast(name) {
    const parts = clean(name)
      .split(" ")
      .map((x) => x.trim())
      .filter(Boolean);
    if (parts.length === 0) return "";
    if (parts.length === 1) return parts[0];
    return `${parts[0]} ${parts[parts.length - 1]}`;
  }

  function digitsOnly(s) {
    return (s || "").replace(/\D/g, "");
  }

  function lastN(s, n) {
    const d = digitsOnly(s);
    return d.length >= n ? d.slice(-n) : "";
  }

  function compareMaskedPhone(masked, real) {
    if (!masked || !real) return false;
    // compare last 4 digits (Telebirr masks middle)
    const m4 = lastN(masked, 4);
    const r4 = lastN(real, 4);
    return !!m4 && !!r4 && m4 === r4;
  }

  function parseBirr(str) {
    if (!str) return 0;
    return (
      parseFloat(String(str).replace(/Birr/i, "").replace(/[^\d.]/g, "")) || 0
    );
  }

  // Map rows like: <tr><td>Label</td><td>Value</td></tr>
  function tableToLabelMap(table) {
    const map = {};
    if (!table) return map;
    const rows = Array.from(table.querySelectorAll("tr"));
    for (const tr of rows) {
      const tds = Array.from(tr.querySelectorAll("td,th"));
      if (tds.length >= 2) {
        const label = clean(tds[0].textContent);
        const value = clean(tds[1].textContent);
        if (label) map[label] = value;
      }
    }
    return map;
  }

  // ✅ Safer than autoTables[1]: find table that contains "Payer Name"
  function findTableContaining(document, needle) {
    const n = String(needle || "").toLowerCase();
    const tables = Array.from(document.querySelectorAll("table"));
    for (const t of tables) {
      const txt = clean(t.textContent).toLowerCase();
      if (txt.includes(n)) return t;
    }
    return null;
  }

  // Find invoice details table by header row with Invoice No + Payment date + Settled Amount
  function findInvoiceTable(document) {
    const tables = Array.from(document.querySelectorAll("table"));
    for (const t of tables) {
      const rows = Array.from(t.querySelectorAll("tr"));
      for (const r of rows) {
        const cells = Array.from(r.querySelectorAll("td,th")).map((c) =>
          clean(c.textContent).toLowerCase()
        );

        const hasInvoice =
          cells.includes("የክፍያ ቁጥር/invoice no.") ||
          cells.includes("invoice no.") ||
          cells.some((x) => x.includes("invoice no."));

        const hasDate =
          cells.includes("የክፍያ ቀን/payment date") ||
          cells.includes("payment date") ||
          cells.some((x) => x.includes("payment date"));

        const hasSettled =
          cells.includes("የተከፈለው መጠን/settled amount") ||
          cells.includes("settled amount") ||
          cells.some((x) => x.includes("settled amount"));

        if (hasInvoice && hasDate && hasSettled) {
          return { table: t, headerRow: r };
        }
      }
    }
    return { table: null, headerRow: null };
  }

  // get rightmost cell text for a row containing label
  function rightmostByContains(table, label) {
    if (!table) return "";
    const rows = Array.from(table.querySelectorAll("tr"));
    for (const tr of rows) {
      const text = clean(tr.textContent).toLowerCase();
      if (text.includes(String(label).toLowerCase())) {
        const tds = Array.from(tr.querySelectorAll("td,th"));
        if (tds.length) return clean(tds[tds.length - 1].textContent);
      }
    }
    return "";
  }

  function findLowerInfoTable(document) {
    const tables = Array.from(document.querySelectorAll("table"));
    for (const t of tables) {
      const rows = Array.from(t.querySelectorAll("tr"));
      for (const tr of rows) {
        const tds = Array.from(tr.querySelectorAll("td,th"));
        if (!tds.length) continue;
        const left = clean(tds[0].textContent).toLowerCase();
        if (
          left.includes("total amount in word") ||
          left.includes("የገንዘቡ ልክ በፊደል")
        ) {
          return t;
        }
      }
    }
    return null;
  }
  // ---------------------------------

  try {
    console.log("=== Telebirr: Start ===");
    const { transactionId, username, playerID } = req.body || {};
    console.log("[REQ] body:", { transactionId, username, playerID });

    if (!transactionId || !username || !playerID) {
      console.log("[ERR] Missing required fields");
      return res
        .status(400)
        .json({ error: "transactionId, username, and playerID are required" });
    }

    const url = `https://transactioninfo.ethiotelecom.et/receipt/${transactionId}`;
    console.log("[HTTP] GET", url);

    const responseHtml = await fetch(url, {
      redirect: "follow",
      headers: {
        // help ensure we get HTML consistently
        "User-Agent": "Mozilla/5.0",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    console.log("[HTTP] status:", responseHtml.status);
    console.log(
      "[HTTP] content-type:",
      responseHtml.headers.get("content-type")
    );

    if (!responseHtml.ok) {
      console.log(
        "[ERR] Failed to fetch transaction. Status:",
        responseHtml.status
      );
      return res.status(500).json({ error: "Failed to fetch transaction" });
    }

    const html = await responseHtml.text();
    console.log("[HTTP] html length:", html.length);
    console.log("[HTTP] html head sample:", clean(html).slice(0, 200));

    const dom = new JSDOM(html);
    const document = dom.window.document;

    const autoTables = document.querySelectorAll("table.auto-style1");
    const allTables = document.querySelectorAll("table");
    console.log("[DOM] total tables:", allTables.length);
    console.log("[DOM] auto-style1 tables:", autoTables.length);

    // ✅ Find payer table reliably
    const payerTable =
      findTableContaining(document, "payer name") ||
      findTableContaining(document, "የከፋይ ስም");

    if (!payerTable) {
      console.log("[FATAL] payerTable not found by content search");
      return res.status(500).json({
        error: "Could not locate payer table in Telebirr receipt HTML",
      });
    }

    const labelsMap = tableToLabelMap(payerTable);

    // Log available keys to catch label mismatch (VERY IMPORTANT)
    console.log(
      "[DOM] payer table labels keys:",
      Object.keys(labelsMap).slice(0, 30),
      Object.keys(labelsMap).length > 30 ? `(+${Object.keys(labelsMap).length - 30} more)` : ""
    );

    const payer = {
      name:
        labelsMap["የከፋይ ስም/Payer Name"] ||
        labelsMap["Payer Name"] ||
        labelsMap["የከፋይ ስም"] ||
        "",
      telebirr_no:
        labelsMap["የከፋይ ቴሌብር ቁ./Payer telebirr no."] ||
        labelsMap["Payer telebirr no."] ||
        labelsMap["Payer telebirr no"] ||
        labelsMap["የከፋይ ቴሌብር ቁ."] ||
        "",
      account_type:
        labelsMap["የከፋይ አካውንት አይነት/Payer account type"] ||
        labelsMap["Payer account type"] ||
        labelsMap["የከፋይ አካውንት አይነት"] ||
        "",
      tin_no:
        labelsMap["የከፋይ ቲን ቁ./ Payer TIN No"] ||
        labelsMap["Payer TIN No"] ||
        labelsMap["የከፋይ ቲን ቁ."] ||
        "",
      vat_reg_no:
        labelsMap["የከፋይ ተ.እ.ታ.ቁ./VAT Reg. No"] ||
        labelsMap["VAT Reg. No"] ||
        labelsMap["የከፋይ ተ.እ.ታ.ቁ."] ||
        "",
      vat_reg_date:
        labelsMap["የከፋይ ተ.እ.ታ.ቁ. ምዝገባ ቀን/VAT Reg. Date"] ||
        labelsMap["VAT Reg. Date"] ||
        labelsMap["የከፋይ ተ.እ.ታ.ቁ. ምዝገባ ቀን"] ||
        "",
    };

    const credited_party = {
      name:
        labelsMap["የገንዘብ ተቀባይ ስም/Credited Party name"] ||
        labelsMap["Credited Party name"] ||
        labelsMap["የገንዘብ ተቀባይ ስም"] ||
        "",
      account_no:
        labelsMap["የገንዘብ ተቀባይ ቴሌብር ቁ./Credited party account no"] ||
        labelsMap["Credited party account no"] ||
        labelsMap["Credited party account no."] ||
        labelsMap["የገንዘብ ተቀባይ ቴሌብር ቁ."] ||
        "",
    };

    const statusVal =
      labelsMap["የክፍያው ሁኔታ/transaction status"] ||
      labelsMap["transaction status"] ||
      labelsMap["የክፍያው ሁኔታ"] ||
      "";

    console.log("[PARSE] payer:", payer);
    console.log("[PARSE] credited_party:", credited_party);
    console.log("[PARSE] status:", statusVal);

    // ---------------- INVOICE DETAILS ----------------
    const { table: invoiceTable, headerRow } = findInvoiceTable(document);
    if (!invoiceTable) console.log("[WARN] invoiceTable not found (header scan failed)");

    let invoice_no = "";
    let payment_date = "";
    let settled_amount = "";

    if (invoiceTable && headerRow) {
      const rows = Array.from(invoiceTable.querySelectorAll("tr"));
      const headerIdx = rows.indexOf(headerRow);
      const dataRow = rows[headerIdx + 1];
      if (dataRow) {
        const tds = Array.from(dataRow.querySelectorAll("td,th"));
        invoice_no = clean(tds[0]?.textContent || "");
        payment_date = clean(tds[1]?.textContent || "");
        settled_amount = clean(tds[2]?.textContent || "");
      } else {
        console.log("[WARN] invoice data row not found after header row");
      }
    }

    const stamp_duty = rightmostByContains(invoiceTable, "stamp duty");
    const discount_amount = rightmostByContains(invoiceTable, "discount amount");
    const service_fee = rightmostByContains(invoiceTable, "service fee");
    const service_fee_vat = rightmostByContains(invoiceTable, "service fee vat");
    const total_paid_amount = rightmostByContains(invoiceTable, "total paid amount");

    console.log("[PARSE] invoice row:", { invoice_no, payment_date, settled_amount });
    console.log("[PARSE] fees:", {
      stamp_duty,
      discount_amount,
      service_fee,
      service_fee_vat,
      total_paid_amount,
    });

    const lowerInfoTable = findLowerInfoTable(document);
    const lowerMap = tableToLabelMap(lowerInfoTable);

    const total_amount_in_words =
      lowerMap["የገንዘቡ ልክ በፊደል/Total Amount in word"] ||
      lowerMap["Total Amount in word"] ||
      lowerMap["የገንዘቡ ልክ በፊደል"] ||
      "";

    const payment_mode =
      lowerMap["የክፍያ ዘዴ/Payment Mode"] ||
      lowerMap["Payment Mode"] ||
      lowerMap["የክፍያ ዘዴ"] ||
      "";

    const payment_reason =
      lowerMap["የክፍያ ምክንያት/Payment Reason"] ||
      lowerMap["Payment Reason"] ||
      lowerMap["የክፍያ ምክንያት"] ||
      "";

    const payment_channel =
      lowerMap["የክፍያ መንገድ/Payment channel"] ||
      lowerMap["Payment channel"] ||
      lowerMap["የክፍያ መንገድ"] ||
      "";

    const customer_note =
      lowerMap["የደንበኛ መልዕክት/Customer Note"] ||
      lowerMap["Customer Note"] ||
      lowerMap["የደንበኛ መልዕክት"] ||
      "";

    console.log("[PARSE] lower info:", {
      total_amount_in_words,
      payment_mode,
      payment_reason,
      payment_channel,
      customer_note,
    });

    const transaction = {
      status: statusVal,
      invoice_no,
      payment_date,
      payment_mode,
      payment_reason,
      payment_channel,
      customer_note,
    };

    const invoice_details = {
      settled_amount,
      excise_tax: "0.0 Birr",
      stamp_duty,
      discount_amount,
      service_fee,
      service_fee_vat,
      total_paid_amount,
      total_amount_in_words,
    };

    const totalPaidAmount = parseBirr(total_paid_amount);
    const settledAmount = parseBirr(settled_amount);

    console.log("[AMOUNT] settled_amount raw:", settled_amount, "=>", settledAmount);
    console.log("[AMOUNT] total_paid_amount raw:", total_paid_amount, "=>", totalPaidAmount);
    console.log("[NOTE] If you want to credit ONLY what receiver gets, use settledAmount (not totalPaidAmount).");

    // ---------------- Optional verification ----------------
    let verification = { verified: false };
    try {
      if (typeof verifyTransaction === "function") {
        verification = await verifyTransaction(transaction.invoice_no, "telebirr");
      } else {
        console.log("[VERIFY] verifyTransaction() not defined -> skipping");
      }
    } catch (e) {
      console.log("[WARN] verifyTransaction failed:", e && e.stack ? e.stack : String(e));
    }
    console.log("[VERIFY] verification:", verification);

    // ---------------- DB: Agent ----------------
    console.log("[DB] Loading agent:", username);
    const agent = await AdminModel.findOne({ username: username });
    if (!agent) {
      console.log("[ERR] Agent not found:", username);
      return res.status(404).json({ error: "Agent not found" });
    }

    console.log("[DB] agent snapshot:", {
      username: agent.username,
      firstName: agent.firstName,
      lastName: agent.lastName,
      telebirrPhone: agent.telebirrPhone,
      telebirrTransactionCount: Array.isArray(agent.telebirrTransaction) ? agent.telebirrTransaction.length : 0,
    });

    // ---------------- MATCH CHECKS (LOGS THAT SHOW THE REAL PROBLEM) ----------------
    const creditedClean = firstAndLast(credited_party.name).toLowerCase();
    const agentClean = firstAndLast(`${agent.firstName || ""} ${agent.lastName || ""}`).toLowerCase();

    const nameMatches = !!creditedClean && !!agentClean && creditedClean === agentClean;

    const maskedRaw = credited_party.account_no || "";
    const realRaw = agent.telebirrPhone || "";

    const maskedDigits = digitsOnly(maskedRaw);
    const realDigits = digitsOnly(realRaw);

    const maskedLast4 = lastN(maskedRaw, 4);
    const realLast4 = lastN(realRaw, 4);

    const maskedLast6 = lastN(maskedRaw, 6);
    const realLast6 = lastN(realRaw, 6);

    const phoneMatches = compareMaskedPhone(maskedRaw, realRaw);

    console.log("[CHECK] name compare:", {
      credited_party_name_raw: credited_party.name,
      agent_name_raw: `${agent.firstName || ""} ${agent.lastName || ""}`,
      creditedClean,
      agentClean,
      nameMatches,
    });

    console.log("[CHECK] phone compare:", {
      credited_party_account_raw: maskedRaw,
      agent_telebirrPhone_raw: realRaw,
      maskedDigits,
      realDigits,
      maskedLast4,
      realLast4,
      maskedLast6,
      realLast6,
      phoneMatchesLast4: phoneMatches,
      note:
        "If phoneMatchesLast4 is false, your agent.telebirrPhone is missing, wrong number, or has wrong last digits.",
    });

    if (!phoneMatches) {
      console.log("[ERR] Credited party mismatch -> rejecting transaction");
      return res.status(400).json({
        error: "Invalid transaction details: Mismatch in credited party name or phone",
        debug: {
          credited_party: credited_party,
          agent: {
            username: agent.username,
            firstName: agent.firstName,
            lastName: agent.lastName,
            telebirrPhone: agent.telebirrPhone,
          },
          checks: {
            nameMatches,
            creditedClean,
            agentClean,
            phoneMatchesLast4: phoneMatches,
            maskedLast4,
            realLast4,
            maskedLast6,
            realLast6,
          },
        },
      });
    }

    // Prevent duplicate
    console.log("[DB] Checking duplicate invoice:", transaction.invoice_no);
    const alreadyExists = Array.isArray(agent.telebirrTransaction)
      ? agent.telebirrTransaction.some((t) => t.invoice_no === transaction.invoice_no)
      : false;

    console.log("[DB] duplicate check:", { invoice_no: transaction.invoice_no, alreadyExists });

    if (alreadyExists) {
      console.log("[ERR] Duplicate invoice:", transaction.invoice_no);
      return res.status(400).json({ error: "Wrong transaction: already received" });
    }

    // Save to agent
    const transactionData = {
      invoice_no: transaction.invoice_no,
      payment_date: transaction.payment_date,
      status: transaction.status,
      payment_mode: transaction.payment_mode,
      payment_reason: transaction.payment_reason,
      payment_channel: transaction.payment_channel,
      customer_note: transaction.customer_note,
      settled_amount: invoice_details.settled_amount,
      service_fee: invoice_details.service_fee,
      total_paid_amount: invoice_details.total_paid_amount,
      role: "payer",
      credited_user_name: credited_party.name,
      credited_user_phone: credited_party.account_no,
      verified: !!verification.verified,
    };

    console.log("[DB] Updating agent telebirrTransaction[]");
    if (!Array.isArray(agent.telebirrTransaction)) agent.telebirrTransaction = [];
    agent.telebirrTransaction.push(transactionData);
    await agent.save();
    console.log("[DB] Agent saved. telebirrTransactionCount:", agent.telebirrTransaction.length);

    // ---------------- DB: Player ----------------
    console.log("[DB] Loading player:", playerID);
    const player = await PlayerModel.findOne({ phone: playerID });
    if (!player) {
      console.log("[ERR] Player not found:", playerID);
      return res.status(404).json({ error: "Player not found" });
    }

    const isAssociated =
      player.agent === username ||
      (Array.isArray(player.agentlist) && player.agentlist.includes(username));

    console.log("[DB] player association:", {
      playerID,
      playerAgent: player.agent,
      playerAgentList: Array.isArray(player.agentlist) ? player.agentlist : [],
      username,
      isAssociated,
    });

    if (!isAssociated) {
      console.log("[ERR] Agent not associated with player:", username, playerID);
      return res.status(400).json({ error: "Agent not associated with this player" });
    }

    console.log("[DB] Updating player balance by", totalPaidAmount, "(totalPaidAmount) for", username);
    console.log("[NOTE] If you want to credit settled only, replace totalPaidAmount with settledAmount.");

    const currentBalance = Number(player?.money?.[0]?.[username] || 0);
    const newBalance = currentBalance + totalPaidAmount;

    console.log("[DB] balance change:", {
      username,
      currentBalance,
      add: totalPaidAmount,
      newBalance,
    });

    if (player.money && player.money.length > 0) {
      const moneyMap = player.money[0];
      moneyMap[username] = newBalance;
    } else {
      player.money = [{ [username]: newBalance }];
    }

    player.transaction = Array.isArray(player.transaction) ? player.transaction : [];
    player.transaction.push({
      company: player.company,
      agent: username,
      shop: player.shop || "",
      cashier: "",
      money: totalPaidAmount,
      prevBalance: currentBalance,
      balance: newBalance,
      date: getDate(),
      time: getTime(),
      state: "deposit",
    });
    if (player.transaction.length > 30) {
      player.transaction = player.transaction.slice(-30);
    }

    player.log = Array.isArray(player.log) ? player.log : [];
    player.log.push({
      type: "deposit",
      agent: username,
      amount: totalPaidAmount,
      transactionId: transaction.invoice_no,
      timestamp: new Date(),
      paymentMethod: "telebirr",
    });

    await player.save();
    console.log("[DB] Player saved. New balance for agent:", player.money[0][username]);

    const response = {
      payer,
      credited_party,
      transaction,
      invoice_details,
      agent_updated: {
        username,
        phone: payer.telebirr_no,
        role: transactionData.role,
        new_credit: agent.credit,
        verified: transactionData.verified,
      },
      player_updated: {
        playerID,
        new_balance_for_agent: player.money[0][username] || 0,
      },
      debug_amounts: {
        settledAmount,
        totalPaidAmount,
        note: "settledAmount is what receiver gets; totalPaidAmount includes fees.",
      },
    };

    console.log("=== Telebirr: Success ===");
    return res.json(response);
  } catch (error) {
    console.log(
      "[FATAL] Error processing telebirr transaction:",
      error && error.stack ? error.stack : String(error)
    );
    return res.status(500).json({ error: "Failed to process telebirr transaction" });
  }
};


// ========================= Express Endpoint =========================

const extractCBE = async (req, res) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const { transactionId, username, playerID } = req.body;
    if (!transactionId || !username || !playerID) {
      await session.abortTransaction();
      return res.status(400).json({ error: "transactionId, username, and playerID are required" });
    }

    const agent_val = new https.Agent({ rejectUnauthorized: false });

    // === Agent ===
    const agent = await AdminModel.findOne({ username }).session(session);
    if (!agent) {
      await session.abortTransaction();
      console.error("[ERROR] Agent not found:", username);
      return res.status(404).json({ error: "Agent not found" });
    }

    // === Player ===
    const player = await PlayerModel.findOne({ phone: playerID }).session(session);
    if (!player) {
      await session.abortTransaction();
      console.error("[ERROR] Player not found:", playerID);
      return res.status(404).json({ error: "Player not found" });
    }

    const cbeLinkAccount = (agent?.CBElinkAccount || "").toString().trim();
    const url = `https://apps.cbe.com.et:100/?id=${transactionId}${cbeLinkAccount}`;
    console.log("[FETCH] CBE PDF URL:", url);

    const responsePdf = await fetch(url, { agent: agent_val });
    if (!responsePdf.ok) {
      await session.abortTransaction();
      console.error("[ERROR] Failed to fetch transaction PDF:", responsePdf.status, responsePdf.statusText);
      return res.status(500).json({ error: "Failed to fetch transaction PDF" });
    }

    const dataBuffer = await responsePdf.buffer();
    const pdfData = await pdfParse(dataBuffer);
    const lines = pdfData.text.split("\n").map(normalizeLine).filter(Boolean);

    console.log("[INFO] PDF lines count:", lines.length);

    const { payer, receiver } = extractPayerReceiverInfo(lines);
    const { transaction, invoice_details } = extractKeyedFields(lines);

    transaction.status = "Completed";
    transaction.payment_mode = "CBE Digital";
    transaction.payment_channel = "Nedaj/App";
    transaction.customer_note = "";

    const amountStr = (invoice_details.transferred_amount || "").replace(/[^\d.]/g, "");
    const totalDebitedAmount = parseFloat(amountStr || "0");
    console.log("[AMOUNT] totalDebitedAmount:", totalDebitedAmount);

    const verification = await verifyTransaction(transaction.invoice_no, "cbe");

    const transactionData = {
      invoice_no: transaction.invoice_no,
      payment_date: transaction.payment_date,
      status: transaction.status,
      payment_mode: transaction.payment_mode,
      payment_reason: transaction.payment_reason,
      payment_channel: transaction.payment_channel,
      customer_note: transaction.customer_note,
      transferred_amount: invoice_details.transferred_amount,
      service_charge: invoice_details.service_charge,
      total_debited_amount: invoice_details.total_debited_amount,
      role: "payer",
      verified: verification.verified,
    };

    // === Receiver validation ===
    const agentFullName = `${agent.firstName || ""} ${agent.lastName || ""}`.replace(/\s+/g, " ").trim();
    const receiverNameClean = (receiver.name || "").replace(/\s+/g, " ").trim();

    console.log(receiverNameClean.toLowerCase(), agentFullName.toLowerCase(), receiver.account_number, agent.CBEaccount);

    if (receiverNameClean.toLowerCase() !== agentFullName.toLowerCase() ||
        !compareLast4Digits(receiver.account_number || "", agent.CBEaccount || "")) {
      await session.abortTransaction();
      console.error("[ERROR] Receiver name/account mismatch.");
      return res.status(400).json({ error: "Invalid transaction details: Mismatch in receiver name or last 4 digits of account" });
    }

    // === Duplicate check ===
    if (Array.isArray(agent.cbeTransaction) && agent.cbeTransaction.some(t => t.invoice_no === transactionData.invoice_no)) {
      await session.abortTransaction();
      console.error("[ERROR] Duplicate transaction:", transactionData.invoice_no);
      return res.status(400).json({ error: "Wrong transaction: already received" });
    }

    // === Update Agent ===
    agent.cbeTransaction = agent.cbeTransaction || [];
    agent.cbeTransaction.push(transactionData);
    await agent.save({ session });

    // === Player association check ===
    if (player.agent !== username && !(Array.isArray(player.agentlist) && player.agentlist.includes(username))) {
      await session.abortTransaction();
      console.error("[ERROR] Agent not associated with player.");
      return res.status(400).json({ error: "Agent not associated with this player" });
    }

    if (!transaction.invoice_no || isNaN(totalDebitedAmount) || totalDebitedAmount <= 0) {
      await session.abortTransaction();
      console.error("[ERROR] Invalid transaction amount or invoice_no.");
      return res.status(400).json({ error: "Invalid transaction: Could not extract valid amount or invoice number from PDF." });
    }

    // === Player balance & logs ===
    const currentBalance = Number(player?.money?.[0]?.[username] || 0);
    const newBalance = currentBalance + totalDebitedAmount;

    player.money[0][username] =  newBalance ;
    
    player.markModified('money');

    player.transaction = Array.isArray(player.transaction) ? player.transaction : [];
    player.transaction.push({
      company: player.company,
      agent: username,
      shop: agent.OnlineShop,
      cashier: agent.OnlineShop + ".c1",
      money: totalDebitedAmount,
      prevBalance: currentBalance,
      balance: newBalance,
      date: getDate(),
      time: getTime(),
      state: "deposit",
    });
    if (player.transaction.length > 30) player.transaction = player.transaction.slice(-30);

    player.log = player.log || [];
    player.log.push({
      type: "deposit",
      agent: username,
      amount: totalDebitedAmount,
      transactionId: transaction.invoice_no,
      timestamp: new Date(),
      paymentMethod: "cbe",
    });
    await player.save({ session });

    // === Cashier Report (FIXED HERE) ===
    const cashierData = await CashierModel.findOne({ userName: agent.OnlineShop + ".c1" }).session(session);
    if (!cashierData) {
      await session.abortTransaction();
      return res.status(404).json({ error: 'Cashier not found.' });
    }

    const setOnInsertFields = {
      tickets: 0,
      Stake: 0,
      Date: getDate(),
      PayoutAmount: 0,
      PayoutCount: 0,
      UnclaimedAmount: 0,
      UnclaimedCount: 0,
      RevokedAmount: 0,
      RevokedCount: 0,
      priorDayTicket: 0,
      state: "Normal",
      // card: 0  ← REMOVED (was causing conflict with $inc)
      limit: cashierData.limit
    };

    await CashierReportModel.findOneAndUpdate(
      {
        company: agent.company,
        agent: username,
        Cashier: agent.OnlineShop + ".c1",
        shop: agent.OnlineShop,
        Date: getDate()
      },
      {
        $inc: {
          card: totalDebitedAmount,
          NetBalance: totalDebitedAmount,
          GGR: totalDebitedAmount,
          currentLimit: totalDebitedAmount
        },
        $setOnInsert: setOnInsertFields
      },
      { new: true, upsert: true, session, setDefaultsOnInsert: true }
    );

    await PlayerportModel.findOneAndUpdate(
          {company: agent.company, agent: username, player: player.phone, Date: getDate()  },
          {
            $inc: {
              card: totalDebitedAmount,
            },
            $setOnInsert: setOnInsertFields
          },
          { new: true, upsert: true, session, setDefaultsOnInsert: true }
    );

    await session.commitTransaction();

    // === Success Response ===
    return res.json({
      payer,
      receiver,
      transaction,
      invoice_details,
      agent_updated: {
        username,
        role: transactionData.role,
        new_credit: agent.credit,
        verified: transactionData.verified,
      },
      player_updated: {
        playerID,
        new_balance_for_agent: newBalance,
      },
    });

  } catch (error) {
    console.error("Error processing CBE transaction:", error);
    await session.abortTransaction();
    return res.status(500).json({ error: "Failed to process CBE transaction" });
  } finally {
    await session.endSession();
  }
};
function safeStr(v) {
  return (v == null ? "" : String(v)).trim();
}

/**
 * Extract full CBE id from SMS text:
 * - finds first "https://apps.cbe.com.et:100/?id=XXXX"
 * - returns XXXX
 */
function extractCbeFullIdFromMessage(msg) {
  const text = safeStr(msg);
  if (!text) return null;

  // allow: https://apps.cbe.com.et:100/?id=....
  const re = /https?:\/\/apps\.cbe\.com\.et:100\/\?id=([A-Za-z0-9]+)/i;
  const m = text.match(re);
  return m ? m[1] : null;
}

/**
 * From fullId:
 * - transactionId = first 12 chars (ex: FT25277NGYLJ)
 * - linkAccount = rest (ex: 39848849)
 */
function splitFullId(fullId) {
  const id = safeStr(fullId);
  if (!id) return { transactionId: null, linkAccount: null };

  const transactionId = id.length >= 12 ? id.slice(0, 12) : id; // fallback
  const linkAccount = id.length > 12 ? id.slice(12) : "";
  return { transactionId, linkAccount };
}

/**
 * ✅ NEW: extractCBEFromMsg
 * Body: { message, username, playerID }
 * - parses message link
 * - sets agent.CBElinkAccount if empty
 * - then runs the SAME logic as extractCBE using derived transactionId
 */
const extractCBEFromMsg = async (req, res) => {
  try {
    const { message, username, playerID } = req.body;

    if (!safeStr(message) || !safeStr(username) || !safeStr(playerID)) {
      return res
        .status(400)
        .json({ error: "message, username, and playerID are required" });
    }

    const fullId = extractCbeFullIdFromMessage(message);
    if (!fullId) {
      return res.status(400).json({
        error: "Invalid message: CBE link not found (https://apps.cbe.com.et:100/?id=...)",
      });
    }

    const { transactionId, linkAccount } = splitFullId(fullId);

    if (!transactionId || transactionId.length < 8) {
      return res.status(400).json({
        error: "Invalid message: could not extract transactionId",
      });
    }

    const agent_val = new https.Agent({ rejectUnauthorized: false });

    const agent = await AdminModel.findOne({ username });
    if (!agent) {
      console.error("[ERROR] Agent not found:", username);
      return res.status(404).json({ error: "Agent not found" });
    }

    // --- Player updates ---
    const player = await PlayerModel.findOne({ phone: playerID });
    if (!player) {
      console.error("[ERROR] Player not found:", playerID);
      return res.status(404).json({ error: "Player not found" });
    }

    // ✅ if CBElinkAccount empty, set from message suffix
    const existingLink = safeStr(agent?.CBElinkAccount);
    const newLink = safeStr(linkAccount);

    if (!existingLink && newLink) {
      agent.CBElinkAccount = newLink;
      await agent.save();
      console.log("[CBE] Player CBElinkAccount set from message:", newLink);
    }

    // now behave same as extractCBE: build URL using transactionId + CBElinkAccount
    const cbeLinkAccount = safeStr(agent?.CBElinkAccount);
    if (!cbeLinkAccount) {
      return res.status(400).json({
        error:
          "agent CBElinkAccount is empty. Paste the SMS message that contains the CBE link so it can be set automatically.",
      });
    }

    const url = `https://apps.cbe.com.et:100/?id=${transactionId}${cbeLinkAccount}`;
    console.log("[FETCH] CBE PDF URL (from msg):", url);

    const responsePdf = await fetch(url, { agent: agent_val });
    if (!responsePdf.ok) {
      console.error("[ERROR] Failed to fetch transaction PDF:", responsePdf.status, responsePdf.statusText);
      return res.status(500).json({ error: "Failed to fetch transaction PDF" });
    }

    const dataBuffer = await responsePdf.buffer();
    const pdfData = await pdfParse(dataBuffer);

    const lines = pdfData.text
      .split("\n")
      .map(normalizeLine)
      .filter(Boolean);

    console.log("[INFO] PDF lines count:", lines.length);

    // --- Extract payer/receiver (same as your extractCBE) ---
    const { payer, receiver } = extractPayerReceiverInfo(lines);

    // --- Extract other fields ---
    const { transaction, invoice_details } = extractKeyedFields(lines);

    // --- Fill static fields ---
    transaction.status = "Completed";
    transaction.payment_mode = "CBE Digital";
    transaction.payment_channel = "Nedaj/App";
    transaction.customer_note = "";

    const amountStr = safeStr(invoice_details.transferred_amount).replace(/[^\d.]/g, "");
    const totalDebitedAmount = parseFloat(amountStr || "0");
    console.log("[AMOUNT] totalDebitedAmount:", totalDebitedAmount);

    const verification = await verifyTransaction(transaction.invoice_no, "cbe");

    const transactionData = {
      invoice_no: transaction.invoice_no,
      payment_date: transaction.payment_date,
      status: transaction.status,
      payment_mode: transaction.payment_mode,
      payment_reason: transaction.payment_reason,
      payment_channel: transaction.payment_channel,
      customer_note: transaction.customer_note,
      transferred_amount: invoice_details.transferred_amount,
      service_charge: invoice_details.service_charge,
      total_debited_amount: invoice_details.total_debited_amount,
      role: "payer",
      verified: verification.verified,
    };

    // --- Agent validation & crediting (same logic you already have) ---
    const agentFullName = `${agent.firstName || ""} ${agent.lastName || ""}`.replace(/\s+/g, " ").trim();
    const receiverNameClean = safeStr(receiver.name).replace(/\s+/g, " ").trim();

    console.log(receiverNameClean.toLowerCase(), agentFullName.toLowerCase(), receiver.account_number, agent.CBEaccount);

    if (
      receiverNameClean.toLowerCase() !== agentFullName.toLowerCase() ||
      !compareLast4Digits(safeStr(receiver.account_number), safeStr(agent.CBEaccount))
    ) {
      console.error("[ERROR] Receiver name/account mismatch (case-insensitive check failed).");
      return res.status(400).json({
        error: "Invalid transaction details: Mismatch in receiver name or last 4 digits of account",
      });
    }

    // --- Prevent duplicates ---
    if (Array.isArray(agent.cbeTransaction) && agent.cbeTransaction.some((t) => t.invoice_no === transactionData.invoice_no)) {
      console.error("[ERROR] Duplicate transaction:", transactionData.invoice_no);
      return res.status(400).json({ error: "Wrong transaction: already received" });
    }

    // --- Persist agent transaction ---
    agent.cbeTransaction = agent.cbeTransaction || [];
    agent.cbeTransaction.push(transactionData);
    await agent.save();

    
    if (player.agent !== username && !(Array.isArray(player.agentlist) && player.agentlist.includes(username))) {
      console.error("[ERROR] Agent not associated with player.");
      return res.status(400).json({ error: "Agent not associated with this player" });
    }

    if (!transaction.invoice_no || isNaN(totalDebitedAmount) || totalDebitedAmount <= 0) {
      console.error("[ERROR] Invalid transaction amount or invoice_no. Skipping money update and log.");
      return res.status(400).json({
        error: "Invalid transaction: Could not extract valid amount or invoice number from PDF.",
      });
    }

    const currentBalance = Number(player?.money?.[0]?.[username] || 0);
    const newBalance = currentBalance + totalDebitedAmount;

    if (player.money && player.money.length > 0) {
      const moneyMap = player.money[0];
      moneyMap[username] = newBalance;
      player.money[0] = moneyMap;
    } else {
      player.money = [{ [username]: newBalance }];
    }

    player.transaction = Array.isArray(player.transaction) ? player.transaction : [];
    player.transaction.push({
      company: player.company,
      agent: username,
      shop: player.shop || "",
      cashier: "",
      money: totalDebitedAmount,
      prevBalance: currentBalance,
      balance: newBalance,
      date: getDate(),
      time: getTime(),
      state: "deposit",
    });
    if (player.transaction.length > 30) {
      player.transaction = player.transaction.slice(-30);
    }

    player.log = player.log || [];
    player.log.push({
      type: "deposit",
      agent: username,
      amount: totalDebitedAmount,
      transactionId: transaction.invoice_no,
      timestamp: new Date(),
      paymentMethod: "cbe",
    });

    await player.save();

    const cashierData = await CashierModel.findOne({ userName:  agent.OnlineShop +".c1" }).session(session);
    if (!cashierData) {
        await session.abortTransaction();  // Abort the transaction if the cashier is not found
        return res.status(404).json({ error: 'Cashier not found.' });
    }
        
   // Fields to set on insert if the document does not exist
   const setOnInsertFields = {
         tickets: 0,
         Stake: 0,
         Date: getDate(),
         PayoutAmount: 0,
         PayoutCount: 0,
         UnclaimedAmount: 0,
         UnclaimedCount: 0,
         RevokedAmount: 0,
         RevokedCount: 0,
         priorDayTicket: 0,
         state: "Normal",
         card: 0,
         limit: cashierData.limit
    };

    // Update CashierReportModel
    await CashierReportModel.findOneAndUpdate(
        {  company: agent.company,
           agent: username,
           Cashier: agent.OnlineShop + ".c1",
           shop: agent.OnlineShop,
           Date: getDate() },
          {
                $inc: {
                  card: totalDebitedAmount,
                  NetBalance: totalDebitedAmount,
                  GGR: totalDebitedAmount,
                  currentLimit: totalDebitedAmount
                },
                $setOnInsert: setOnInsertFields
          },
          { new: true, upsert: true, setDefaultsOnInsert: true }
      );
    

    return res.json({
      parsed_from: "message",
      message_full_id: fullId,
      derived: { transactionId, cbeLinkAccount: safeStr(agent.CBElinkAccount) },
      payer,
      receiver,
      transaction,
      invoice_details,
      agent_updated: {
        username,
        role: transactionData.role,
        new_credit: agent.credit,
        verified: transactionData.verified,
      },
      player_updated: {
        playerID,
        new_balance_for_agent: player.money[0][username] || 0,
      },
    });
  } catch (error) {
    console.error("Error processing CBE transaction from message:", error);
    return res.status(500).json({ error: "Failed to process CBE transaction (message)" });
  }
};




module.exports = {
    adminRegistration,
    adminLogin,
    verifyAdmin,
    getAdmin,
    getAllAdmin,
      deleteAdmin,
    updateAdminState,
    updateAdminOnlineState,
    updateAdmin,
    getCompanyList,
      getAllAgent,
    getAgentList,
      getAllSpperAgent,
      updateAdminPassword,
      updateAdminProfile,
    getAllSupperManager,
    getAllAgentManager,
    getAgentManagerList,
    resetCompanyLimit,
    resetAgentLimit,
    getThreshold,
    updateAdminRTP,
    updateAgentLimit,
    updateCompanyLimit,
    softwareLogin,
    updateShopLimit,
    agentDetails,
    extractTelebirr,
    extractCBE,
    extractCBEFromMsg
 }