const AgentModel = require('../models/agentModel');
const TicketModel = require('../models/TicketModel');
const JWT_SECRET = process.env.JWT_SECRET
const bcrypt = require("bcrypt");
const jwt  =  require("jsonwebtoken");
const dotenv = require( 'dotenv');
/* POST : http://localhost:5001/api/agentRegister */
/* { "fullName" : "Nati1234"
   "username" : "Nati1234"
   "password" : "Nati1234"
   "mobile" : "0973153901"
   "status" : ""
   "action" : ""
   } */

const agentRegistration = async (req, res, next) => {
    try {
        const {firstName,lastName,userName, password} = req.body;
    
        //check the existing user
        const existUsername = new Promise((resolve,reject)=>{
            AgentModel.findOne({ userName })
                     .then((result)=>{
                              if(result)  {
                           
                                reject({error: "Please use unique username"})
                                }
                              resolve();
                     }).catch((error)=>{
                              reject({error})
                     })
            })

        Promise.all([existUsername]).then(()=>{
            if(password){
                bcrypt.hash(password, '$2a$10$CwTycUXWue0Thq9StjUM0u')
                .then(hashedPassword=>{
                     const  agent = new AgentModel({
                        firstName: firstName,
                        lastName: lastName,
                        userName: userName,
                        password: hashedPassword,
                        status: 'Active',
                        action: ''
                     });
                     //return save result as response
                     agent.save()
                     .then(result => res.status(201).send({msg: "Agent register successfuly"}))
                     .catch(error=>{
                        return res.status(500).send({
                            error: "Enable to save "
                        })
                    })
    
                }).catch(error=>{
                    return res.status(500).send({
                        error: "Enable to hashed passord"
                    })
                })
            }
        }).catch((error)=>{
            return res.status(500).send({error})
        })
     }catch{
        return res.status(500).send("Registration error")
     }
}

/* POST : http://localhost:5001/api/agentLogin */
/* { "username" : "Nati1234"
   "password" : "Nati1234"
*/
const agentLogin = async (req, res) => {
    const {username, password} = req.body;
   
    try{
        AgentModel.findOne({username})
       .then((user)=>{
         bcrypt.compare(password, user.password)
               .then(passwordCheck => {
                 if(!passwordCheck) return res.status(400).send({error: "Don't have password"});
                 //create jwt token
                 const token = jwt.sign({
                               userId: user._id,
                               username: user.username
                               },JWT_SECRET,{expiresIn: "24h"});
                 return res.status(200).send({
                    msg: "Login seccessful...",
                    username: user.username,
                    token                    
                });
                })
                
               .catch(error => {
                   return res.status(400).send({error: "Password does not match"})
               })
        }).catch((error)=>{
            return res.status(404).send({error: "Username not found"})
        })
    }catch{
         return res.status(500).send("0")
    }
 }

 const getAllAgents = async (req, res) => {
    try{
        const pagination = parseInt(req.query.size) ;
        //PageNumber From which Page to Start 
        const pageNumber = parseInt(req.query.start) ;
        const globalFilter = req.query.globalFilter || "" ;
        const columnFilters = req.query.columnFilters || [] ;
        const sorting = req.query.sorting || "" ;


        AgentModel.find(globalFilter != ""?{$or:[
            {"firstName": {$regex: globalFilter, $options:"i"}},
            {"lastName": {$regex: globalFilter, $options:"i"}},
            {"userName": {$regex: globalFilter, $options:"i"}}
        ]}: {})
        //skip takes argument to skip number of entries 
       
        .skip(pageNumber )
        //limit is number of Records we want to display
        //.filter()
        .sort({ "updatedAt": -1 })
        .limit(pagination)
        .then(async(agent)=> {
            var count = await AgentModel.countDocuments(
                globalFilter != ""?{$or:[
                    {"firstName": {$regex: globalFilter, $options:"i"}},
                    {"lastName": {$regex: globalFilter, $options:"i"}},
                    {"userName": {$regex: globalFilter, $options:"i"}}
                ]}:{}
            )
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

 const getFliteredAgents = async (req, res) => {
    try{
        AgentModel.find(req.query)
        .then((agent)=>{
            if(!agent) return res.status(501).send({error: "Coudn't find Agent"})
            AgentModel.count({}, function( err, count){
                return res.status(201).send({agent:agent,count:count})
            }) 
            
        }).catch((error)=>{
            return res.status(500).send({error})
        })
    
    } catch(error){
        return res.status(404).send({error: "Fetching Error"})
    }
 }

 const verifyAgent = async (req, res, next) => {
    try{
     const {userName} =  req.method == "GET"? req.query : req.body;
     //check the user existance
     AgentModel.findOne({userName})
         .then((user)=>{
             if(!user) return res.status(404).send({error: "Coudn't find admin"})
             next();
         }).catch((error)=>{
             return res.status(500).send({error})
         })
 
    } catch(error){
     return res.status(404).send({error: "Authentication Error"})
    }
 
 }
 
 const updateAgent = async (req, res) => {
    try {
        //TicketModel.updateMany({}, { $set: {"shopName": ""} })
        if(true){
            const {_id,firstName,lastName,userName,password,status,Active} = req.body;
           
            AgentModel.findByIdAndUpdate({_id: _id},
                {
                    firstName: firstName,
                    lastName:lastName,
                    userName:userName,                   
                    status:status,
                    Active:Active
                },{ new: true })
            .then((user)=>{
                if(password != " "){
                    bcrypt.hash(password, '$2a$10$CwTycUXWue0Thq9StjUM0u')
                    .then(hashedPassword=>{
                        AgentModel.findOneAndUpdate({_id: _id},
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
            
        }else{
            return res.status(404).send({error: "User Not Found... !"});
        }
    } catch (error) {
        return res.status(404).send({error});
    }
  }

  const updateAgentState = async (req, res) => {
    try {
        if(true){
            const {_id,status} = req.body;
            AgentModel.findByIdAndUpdate({_id: _id},
                {
                    status:status,
                },{ new: true })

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

  const deleteAgent = async (req, res) => {
    try {
        if(true){
            const {agentId} = req.body;
            AgentModel.findOneAndDelete({_id: agentId})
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
  const getShopOwnersList = async (req, res) => {
    try{
        const globalFilter = req.query.globalFilter || "" ;


        AgentModel.find(globalFilter != ""?{$or:[
            {"userName": {$regex: globalFilter, $options:"i"}},
        ]}: {})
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
module.exports = {
    agentRegistration,
    agentLogin,
    getAllAgents,
    getFliteredAgents,
    verifyAgent,
    updateAgent,
    deleteAgent,
    updateAgentState,
    getShopOwnersList
 }