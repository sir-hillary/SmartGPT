import React, { useEffect } from 'react'
import { assets } from '../assets/assets'
import moment from 'moment'
import Markdown from 'react-markdown'
import Prism from 'prismjs'

const Message = ({message, imagePrompt}) => {

  useEffect(()=>{
    Prism.highlightAll();
  },[message.content])
  return (
    <div>
      {message.role === 'user' ? (
        <div className='flex items-start gap-2 justify-end my-4'>
            <div className='flex max-w-2xl flex-col gap-2 rounded-md border border-sky-200 bg-sky-50 p-2 px-4 dark:border-sky-900 dark:bg-[#0b2a3b]'>
              <p className='text-sm dark:text-sky-100'>{message.content}</p>
              <span className='text-xs text-gray-400 dark:text-[#B1A6C0]'>{moment(message.timestamp).fromNow()}</span>
            </div>
            <img src={assets.user_icon} alt="user-icon" className='w-8 rounded-full'/>
        </div>
      )
    :
    (
      <div className='my-4 inline-flex max-w-2xl flex-col gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-2 px-4 dark:border-teal-900 dark:bg-teal-950/40'>
        {message.isImage ? (
          <img
            src={message.content}
            alt={imagePrompt ? `Generated image for: ${imagePrompt}` : "Generated AI image"}
            className='mt-2 w-full max-w-md rounded-md'
          />
        ): (
          <div className='reset-tw text-sm dark:text-emerald-100'><Markdown>{message.content}</Markdown></div>
        )}
        <span className='text-xs text-gray-400 dark:text-[#B1A6C0]'>{moment(message.timestamp).fromNow()}</span>
      </div>
    )}
    </div>
  )
}

export default Message
